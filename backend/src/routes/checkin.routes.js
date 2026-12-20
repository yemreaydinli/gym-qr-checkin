const express = require('express');
const { body, validationResult } = require('express-validator');
const { pool } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { requireGymOwnership } = require('../middleware/ownership');
const { haversineDistanceMeters } = require('../utils/haversine');
const { recordMemberDevice } = require('../utils/device');
const { emitToGym } = require('../socket');
const { checkinLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

function handleValidation(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const firstMsg = errors.array()[0]?.msg;
    const message = firstMsg && firstMsg !== 'Invalid value' ? firstMsg : 'Geçersiz veri.';
    return res.status(400).json({ error: message, details: errors.array() });
  }
  next();
}

// Konum doğruluğu (accuracy) hem bu temel eşikten hem de salonun izin verilen yarıçapından kötüyse reddedilir.
const BASE_MAX_ACCURACY_METERS = Number(process.env.MAX_ACCEPTABLE_ACCURACY_METERS) || 150;

/** Ortak yardımcı: bir check-in kaydı yazar. */
async function recordCheckin({ member_id, gym_id, latitude, longitude, accuracy_meters, distance_meters, result }) {
  const inserted = await pool.query(
    `INSERT INTO checkins (member_id, gym_id, latitude, longitude, accuracy_meters, distance_meters, result)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [member_id, gym_id, latitude, longitude, accuracy_meters, distance_meters, result]
  );
  return inserted.rows[0];
}

function buildBroadcast(member, checkin, membership, deviceInfo = null) {
  return {
    checkin_id: checkin.id,
    result: checkin.result,
    timestamp: checkin.timestamp,
    distance_meters: checkin.distance_meters,
    member: member
      ? {
          id: member.id,
          full_name: member.full_name,
          photo_url: member.photo_url,
        }
      : null,
    package_type: membership ? membership.package_type : null,
    membership_status: membership ? membership.computed_status : null,
    membership_end_date: membership ? membership.end_date : null,
    days_remaining: membership ? membership.days_remaining : null,
    device_count: deviceInfo?.device_count || 0,
    is_new_device: Boolean(deviceInfo?.is_new_device),
  };
}

// ============= (ÜYE) QR OKUTUP GİRİŞ YAP =============
router.post(
  '/',
  checkinLimiter,
  authenticate,
  requireRole('member'),
  [
    body('qr_token').trim().notEmpty().withMessage('QR verisi eksik.'),
    body('latitude').isFloat({ min: -90, max: 90 }).withMessage('Geçersiz enlem.'),
    body('longitude').isFloat({ min: -180, max: 180 }).withMessage('Geçersiz boylam.'),
    body('accuracy').isFloat({ min: 0 }).withMessage('Geçersiz konum doğruluğu.'),
    body('device_fingerprint').optional({ values: 'falsy' }).isString(),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const { qr_token, latitude, longitude, accuracy, device_fingerprint } = req.body;

      // Üye kaydını al (cihaz takibi ve canlı ekran yayını için)
      const memberResult = await pool.query('SELECT * FROM members WHERE id = $1', [req.user.id]);
      const member = memberResult.rows[0] || null;
      if (!member) {
        return res.status(401).json({ error: 'Üye kaydı bulunamadı.' });
      }

      const deviceInfo = await recordMemberDevice(pool, member.id, device_fingerprint);

      // 1) QR token'dan salonu bul (gym_id doğrudan kullanılmıyor)
      const gymResult = await pool.query('SELECT * FROM gyms WHERE qr_token = $1', [qr_token]);
      if (gymResult.rows.length === 0) {
        // Bilinmeyen QR okutulduğunda üyenin kendi salonuna logla (salon hala mevcutsa)
        const fallbackGymRes = await pool.query('SELECT id FROM gyms WHERE id = $1', [member.gym_id]);
        const fallbackGymId = fallbackGymRes.rows[0]?.id || null;

        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: fallbackGymId,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: null,
          result: 'failed_invalid_qr',
        });
        if (fallbackGymId) {
          emitToGym(fallbackGymId, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
        }
        return res.status(404).json({ error: 'Geçersiz QR kod.', checkin: failed });
      }

      const gym = gymResult.rows[0];

      if (!gym.is_active) {
        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: gym.id,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: null,
          result: 'failed_invalid_qr',
        });
        emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
        return res.status(403).json({ error: 'Bu salon şu anda girişlere kapalı (pasif).', checkin: failed });
      }

      // 2) Üyenin gerçekten BU salona ait olduğunu doğrula (yanlış salon QR'ı okutma senaryosu)
      if (member.gym_id !== gym.id) {
        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: gym.id,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: null,
          result: 'failed_wrong_gym',
        });
        emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
        return res.status(403).json({ error: 'Bu QR kod sizin üyesi olduğunuz salona ait değil.', checkin: failed });
      }

      if (member.status === 'suspended') {
        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: gym.id,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: null,
          result: 'failed_suspended',
        });
        emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
        return res.status(403).json({ error: 'Üyeliğiniz askıya alınmış. Salon yönetimi ile iletişime geçin.', checkin: failed });
      }

      // 3) Konum doğruluğu (accuracy) çok kötüyse konumu güvenilir sayma
      const maxAcceptableAccuracy = Math.max(BASE_MAX_ACCURACY_METERS, gym.allowed_radius_meters);
      if (accuracy > maxAcceptableAccuracy) {
        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: gym.id,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: null,
          result: 'failed_low_accuracy',
        });
        emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
        return res.status(400).json({
          error: `Konum doğruluğu yetersiz (±${Math.round(accuracy)}m). Açık bir alanda tekrar deneyin.`,
          checkin: failed,
        });
      }

      // 4) Mesafe hesapla (Haversine) ve izin verilen yarıçapla karşılaştır
      const distance = haversineDistanceMeters(latitude, longitude, gym.latitude, gym.longitude);
      if (distance > gym.allowed_radius_meters) {
        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: gym.id,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: distance,
          result: 'failed_out_of_range',
        });
        emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
        return res.status(400).json({
          error: `Salon dışındasınız (yaklaşık ${Math.round(distance)}m uzaklıkta, izin verilen ${gym.allowed_radius_meters}m).`,
          checkin: failed,
        });
      }

      // 5) Mükerrer giriş kontrolü (salon bazlı ayarlanabilir süre)
      const dupWindowMinutes = gym.duplicate_check_minutes;
      if (dupWindowMinutes > 0) {
        const recentResult = await pool.query(
          `SELECT id FROM checkins
           WHERE member_id = $1 AND gym_id = $2 AND result = 'success'
             AND "timestamp" > now() - ($3 || ' minutes')::interval
           ORDER BY "timestamp" DESC LIMIT 1`,
          [member.id, gym.id, dupWindowMinutes]
        );
        if (recentResult.rows.length > 0) {
          const failed = await recordCheckin({
            member_id: member.id,
            gym_id: gym.id,
            latitude,
            longitude,
            accuracy_meters: accuracy,
            distance_meters: distance,
            result: 'duplicate',
          });
          emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, null, deviceInfo));
          return res.status(429).json({
            error: `Zaten yakın zamanda giriş yaptınız. Lütfen ${dupWindowMinutes} dakika bekleyin.`,
            checkin: failed,
          });
        }
      }

      // 6) Üyelik durumunu tarihe göre otomatik hesapla
      const membershipResult = await pool.query(
        `SELECT *,
                GREATEST(0, (end_date - CURRENT_DATE + 1))::int AS days_remaining,
                CASE
                  WHEN frozen THEN 'frozen'
                  WHEN CURRENT_DATE < start_date THEN 'upcoming'
                  WHEN CURRENT_DATE BETWEEN start_date AND end_date THEN 'active'
                  ELSE 'expired'
                END AS computed_status
         FROM memberships WHERE member_id = $1 ORDER BY end_date DESC, created_at DESC LIMIT 1`,
        [member.id]
      );
      const membership = membershipResult.rows[0];

      if (!membership || membership.computed_status !== 'active') {
        const failed = await recordCheckin({
          member_id: member.id,
          gym_id: gym.id,
          latitude,
          longitude,
          accuracy_meters: accuracy,
          distance_meters: distance,
          result: 'failed_expired_membership',
        });
        emitToGym(gym.id, 'checkin-result', buildBroadcast(member, failed, membership, deviceInfo));

        let errMsg = 'Üyeliğinizin süresi dolmuş. Lütfen salon ile iletişime geçin.';
        if (membership?.computed_status === 'frozen') {
          errMsg = 'Üyeliğiniz dondurulmuş durumda.';
        } else if (membership?.computed_status === 'upcoming') {
          errMsg = `Üyeliğiniz henüz başlamamış (başlangıç: ${membership.start_date}).`;
        }

        return res.status(403).json({
          error: errMsg,
          checkin: failed,
        });
      }

      // 7) BAŞARILI GİRİŞ
      const success = await recordCheckin({
        member_id: member.id,
        gym_id: gym.id,
        latitude,
        longitude,
        accuracy_meters: accuracy,
        distance_meters: distance,
        result: 'success',
      });

      emitToGym(gym.id, 'checkin-result', buildBroadcast(member, success, membership, deviceInfo));

      res.status(201).json({
        checkin: success,
        distance_meters: Math.round(distance),
        gym_name: gym.name,
        member: {
          id: member.id,
          full_name: member.full_name,
          photo_url: member.photo_url,
        },
        membership,
        days_remaining: membership.days_remaining,
        device_count: deviceInfo.device_count,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (ÜYE) KENDİ GİRİŞ GEÇMİŞİ =============
router.get('/me', authenticate, requireRole('member'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c."timestamp", c.distance_meters, c.result, g.name AS gym_name
       FROM checkins c
       LEFT JOIN gyms g ON g.id = c.gym_id
       WHERE c.member_id = $1
       ORDER BY c."timestamp" DESC
       LIMIT 15`,
      [req.user.id]
    );
    res.json({ checkins: result.rows });
  } catch (err) {
    next(err);
  }
});

// ============= (SALON SAHİBİ) GİRİŞ GEÇMİŞİ / RAPORLAMA (ownership korumalı) =============
router.get('/gym/:gymId', authenticate, requireRole('owner'), requireGymOwnership, async (req, res, next) => {
  try {
    const { limit = 100, offset = 0, result } = req.query;

    const params = [req.params.gymId];
    let filter = '';
    if (result) {
      params.push(result);
      filter = `AND c.result = $${params.length}`;
    }
    params.push(Math.min(Math.max(Number(limit) || 100, 1), 500));
    params.push(Math.max(Number(offset) || 0, 0));

    const query = `
      SELECT c.*, m.full_name, m.photo_url,
             ms.package_type,
             ms.end_date AS membership_end_date,
             CASE WHEN ms.end_date IS NOT NULL THEN GREATEST(0, (ms.end_date - CURRENT_DATE + 1))::int ELSE NULL END AS days_remaining,
             COALESCE(dev.device_count, 0)::int AS device_count
      FROM checkins c
      LEFT JOIN members m ON m.id = c.member_id
      LEFT JOIN LATERAL (
        SELECT package_type, end_date FROM memberships WHERE member_id = c.member_id ORDER BY end_date DESC, created_at DESC LIMIT 1
      ) ms ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS device_count FROM member_devices WHERE member_id = c.member_id AND is_active = true
      ) dev ON true
      WHERE c.gym_id = $1 ${filter}
      ORDER BY c."timestamp" DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const historyResult = await pool.query(query, params);
    res.json({ checkins: historyResult.rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
