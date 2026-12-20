const express = require('express');
const bcrypt = require('bcrypt');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { body, validationResult } = require('express-validator');
const { pool } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { requireGymOwnership } = require('../middleware/ownership');
const { generateInviteCode, isValidUuid, normalizePhone } = require('../utils/token');
const { signAccessToken, signRefreshToken } = require('../utils/jwt');
const { recordMemberDevice } = require('../utils/device');

const router = express.Router();
const SALT_ROUNDS = 12;

const ALLOWED_IMAGE_MIME = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const uploadsDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (req, file, cb) => {
      const safeExt = ALLOWED_IMAGE_MIME[file.mimetype] || '.jpg';
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME[file.mimetype]) {
      const err = new Error('Sadece JPG, PNG, WEBP veya GIF formatında resim yüklenebilir.');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

function removeOldPhotoFile(photoUrl) {
  if (!photoUrl || !photoUrl.startsWith('/uploads/')) return;
  const filename = path.basename(photoUrl);
  const fullPath = path.join(uploadsDir, filename);
  fs.promises.unlink(fullPath).catch(() => {});
}

function handleValidation(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const firstMsg = errors.array()[0]?.msg;
    const message = firstMsg && firstMsg !== 'Invalid value' ? firstMsg : 'Geçersiz veri.';
    return res.status(400).json({ error: message, details: errors.array() });
  }
  next();
}

async function generateUniqueInviteCode(dbClient) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = generateInviteCode(8);
    // eslint-disable-next-line no-await-in-loop
    const exists = await dbClient.query('SELECT id FROM members WHERE invite_code = $1', [candidate]);
    if (exists.rows.length === 0) return candidate;
  }
  return generateInviteCode(10);
}

// ============= (SALON SAHİBİ) ÜYE OLUŞTUR + DAVET KODU ÜRET =============
router.post(
  '/gym/:gymId/invite',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  [
    body('full_name').trim().notEmpty().withMessage('Üye adı soyadı zorunlu.'),
    body('phone_number').trim().notEmpty().withMessage('Telefon numarası zorunlu.'),
    body('package_type').trim().notEmpty().withMessage('Paket türü zorunlu.'),
    body('start_date').isISO8601().withMessage('Geçerli bir başlangıç tarihi girin.'),
    body('end_date').isISO8601().withMessage('Geçerli bir bitiş tarihi girin.'),
    body('invite_expires_hours').optional().isInt({ min: 1, max: 720 }),
  ],
  handleValidation,
  async (req, res, next) => {
    const { full_name, phone_number, package_type, start_date, end_date, invite_expires_hours = 72 } = req.body;
    const cleanPhone = normalizePhone(phone_number);

    if (!cleanPhone || cleanPhone.length < 7) {
      return res.status(400).json({ error: 'Geçerli bir telefon numarası girin.' });
    }

    if (new Date(end_date) < new Date(start_date)) {
      return res.status(400).json({ error: 'Bitiş tarihi başlangıç tarihinden önce olamaz.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const invite_code = await generateUniqueInviteCode(client);
      const expiresAt = new Date(Date.now() + Number(invite_expires_hours) * 3600 * 1000);

      const memberResult = await client.query(
        `INSERT INTO members (gym_id, full_name, phone_number, invite_code, invite_code_expires_at, status)
         VALUES ($1, $2, $3, $4, $5, 'invited') RETURNING *`,
        [req.params.gymId, full_name.trim(), cleanPhone, invite_code, expiresAt]
      );

      const member = memberResult.rows[0];

      await client.query(
        `INSERT INTO memberships (member_id, package_type, start_date, end_date)
         VALUES ($1, $2, $3, $4)`,
        [member.id, package_type.trim(), start_date, end_date]
      );

      await client.query('COMMIT');

      res.status(201).json({ member, invite_code, invite_expires_at: expiresAt });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Bu telefon numarasıyla salonda zaten bir üye var.' });
      }
      next(err);
    } finally {
      client.release();
    }
  }
);

// ============= (ÜYE) DAVET KODUYLA HESAP OLUŞTURMA =============
router.post(
  '/register',
  [
    body('invite_code').trim().notEmpty().withMessage('Davet kodu zorunlu.'),
    body('password').isLength({ min: 6 }).withMessage('Şifre en az 6 karakter olmalı.'),
    body('device_fingerprint').optional({ values: 'falsy' }).isString(),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const { invite_code, password, device_fingerprint } = req.body;
      const normalizedCode = invite_code.trim().toUpperCase();

      const result = await pool.query(
        `SELECT m.*, g.name AS gym_name
         FROM members m
         JOIN gyms g ON g.id = m.gym_id
         WHERE UPPER(m.invite_code) = $1`,
        [normalizedCode]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Geçersiz davet kodu.' });
      }

      const member = result.rows[0];

      if (member.invite_used_at) {
        return res.status(409).json({ error: 'Bu davet kodu daha önce kullanılmış.' });
      }
      if (member.invite_code_expires_at && new Date(member.invite_code_expires_at) < new Date()) {
        return res.status(410).json({ error: 'Davet kodunun süresi dolmuş. Salon ile iletişime geçin.' });
      }

      const password_hash = await bcrypt.hash(password, SALT_ROUNDS);
      const nextStatus = member.status === 'suspended' ? 'suspended' : 'active';

      const updated = await pool.query(
        `UPDATE members
         SET password_hash = $1, status = $2, invite_used_at = now(), updated_at = now()
         WHERE id = $3 RETURNING id, full_name, phone_number, gym_id, status`,
        [password_hash, nextStatus, member.id]
      );

      const newMember = { ...updated.rows[0], gym_name: member.gym_name };

      if (device_fingerprint) {
        await recordMemberDevice(pool, newMember.id, device_fingerprint);
      }

      const accessToken = signAccessToken({ id: newMember.id, role: 'member', gym_id: newMember.gym_id });
      const refreshToken = signRefreshToken({ id: newMember.id, role: 'member', gym_id: newMember.gym_id });

      res.status(201).json({ member: newMember, accessToken, refreshToken });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (ÜYE) KENDİ PROFİLİNİ GÖRÜNTÜLE =============
router.get('/me', authenticate, requireRole('member'), async (req, res, next) => {
  try {
    const memberResult = await pool.query(
      `SELECT m.id, m.full_name, m.phone_number, m.photo_url, m.status, m.gym_id, g.name AS gym_name
       FROM members m JOIN gyms g ON g.id = m.gym_id
       WHERE m.id = $1`,
      [req.user.id]
    );

    if (memberResult.rows.length === 0) {
      return res.status(404).json({ error: 'Üye bulunamadı.' });
    }

    const membershipResult = await pool.query(
      `SELECT id, package_type, start_date, end_date, frozen,
              GREATEST(0, (end_date - CURRENT_DATE + 1))::int AS days_remaining,
              CASE
                WHEN frozen THEN 'frozen'
                WHEN CURRENT_DATE < start_date THEN 'upcoming'
                WHEN CURRENT_DATE BETWEEN start_date AND end_date THEN 'active'
                ELSE 'expired'
              END AS computed_status
       FROM memberships WHERE member_id = $1
       ORDER BY end_date DESC, created_at DESC LIMIT 1`,
      [req.user.id]
    );

    const memberRow = memberResult.rows[0];
    res.json({
      member: { ...memberRow, photo_locked: Boolean(memberRow.photo_url) },
      membership: membershipResult.rows[0] || null,
    });
  } catch (err) {
    next(err);
  }
});

// Fotoğraf kilidi kontrolü: üye ilk kez fotoğraf yükledikten sonra kendi başına değiştiremez.
async function ensureMemberPhotoUnlocked(req, res, next) {
  try {
    const prev = await pool.query('SELECT photo_url FROM members WHERE id = $1', [req.user.id]);
    if (prev.rows.length === 0) {
      return res.status(404).json({ error: 'Üye bulunamadı.' });
    }
    if (prev.rows[0].photo_url) {
      return res.status(403).json({
        error: 'Güvenlik nedeniyle profil fotoğrafı ilk yüklemeden sonra kilitlenir. Değişiklik için salon yönetimi ile iletişime geçin.',
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

// ============= (ÜYE) İLK PROFİL FOTOĞRAFINI YÜKLE (sonrasında kilitlenir) =============
router.post('/me/photo', authenticate, requireRole('member'), ensureMemberPhotoUnlocked, upload.single('photo'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Fotoğraf yüklenmedi.' });

    const photo_url = `/uploads/${req.file.filename}`;
    await pool.query('UPDATE members SET photo_url = $1, updated_at = now() WHERE id = $2', [photo_url, req.user.id]);

    res.json({ photo_url, photo_locked: true });
  } catch (err) {
    next(err);
  }
});

// ============= (SALON SAHİBİ) ÜYE LİSTESİ (ownership korumalı) =============
router.get('/gym/:gymId', authenticate, requireRole('owner'), requireGymOwnership, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT m.id, m.full_name, m.phone_number, m.photo_url, m.status,
              m.invite_code, m.invite_code_expires_at, m.invite_used_at, m.created_at,
              ms.id AS membership_id, ms.package_type, ms.start_date, ms.end_date, ms.frozen,
              CASE
                WHEN ms.id IS NULL THEN 'unknown'
                WHEN ms.frozen THEN 'frozen'
                WHEN CURRENT_DATE < ms.start_date THEN 'upcoming'
                WHEN CURRENT_DATE BETWEEN ms.start_date AND ms.end_date THEN 'active'
                ELSE 'expired'
              END AS membership_status,
              COALESCE(dev.device_count, 0)::int AS device_count
       FROM members m
       LEFT JOIN LATERAL (
         SELECT * FROM memberships WHERE member_id = m.id ORDER BY end_date DESC, created_at DESC LIMIT 1
       ) ms ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS device_count FROM member_devices WHERE member_id = m.id AND is_active = true
       ) dev ON true
       WHERE m.gym_id = $1
       ORDER BY m.created_at DESC`,
      [req.params.gymId]
    );

    res.json({ members: result.rows });
  } catch (err) {
    next(err);
  }
});

// ============= (SALON SAHİBİ) ÜYE ASKIYA AL / AKTİFLEŞTİR (ownership korumalı) =============
router.patch(
  '/gym/:gymId/member/:memberId/status',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  [body('status').isIn(['active', 'suspended']).withMessage('Geçersiz üye durumu.')],
  handleValidation,
  async (req, res, next) => {
    try {
      if (!isValidUuid(req.params.memberId)) {
        return res.status(400).json({ error: 'Geçersiz üye kimliği.' });
      }

      const existing = await pool.query(
        'SELECT id, password_hash, status FROM members WHERE id = $1 AND gym_id = $2',
        [req.params.memberId, req.params.gymId]
      );
      if (existing.rows.length === 0) {
        return res.status(404).json({ error: 'Üye bu salonda bulunamadı.' });
      }

      // Henüz şifre belirlememiş (davet aşamasındaki) bir üye askıdan çıkarılırsa 'invited' durumuna döner
      let targetStatus = req.body.status;
      if (targetStatus === 'active' && !existing.rows[0].password_hash) {
        targetStatus = 'invited';
      }

      const result = await pool.query(
        `UPDATE members SET status = $1, updated_at = now()
         WHERE id = $2 AND gym_id = $3 RETURNING id, full_name, status`,
        [targetStatus, req.params.memberId, req.params.gymId]
      );

      res.json({ member: result.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (SALON SAHİBİ) ÜYELİK PAKETİ GÜNCELLE / YENİLE / DONDUR (ownership korumalı) =============
router.patch(
  '/gym/:gymId/member/:memberId/membership',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  [
    body('package_type').optional().trim().notEmpty().withMessage('Paket türü boş olamaz.'),
    body('start_date').optional().isISO8601().withMessage('Geçerli bir başlangıç tarihi girin.'),
    body('end_date').optional().isISO8601().withMessage('Geçerli bir bitiş tarihi girin.'),
    body('frozen').optional().isBoolean().withMessage('Geçersiz dondurma değeri.'),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const { memberId, gymId } = req.params;
      if (!isValidUuid(memberId)) {
        return res.status(400).json({ error: 'Geçersiz üye kimliği.' });
      }

      const memberRes = await pool.query('SELECT id FROM members WHERE id = $1 AND gym_id = $2', [memberId, gymId]);
      if (memberRes.rows.length === 0) {
        return res.status(404).json({ error: 'Üye bu salonda bulunamadı.' });
      }

      const currentRes = await pool.query(
        'SELECT * FROM memberships WHERE member_id = $1 ORDER BY end_date DESC, created_at DESC LIMIT 1',
        [memberId]
      );

      if (currentRes.rows.length === 0) {
        const { package_type, start_date, end_date, frozen = false } = req.body;
        if (!package_type || !start_date || !end_date) {
          return res.status(400).json({ error: 'Yeni üyelik paketi için paket türü, başlangıç ve bitiş tarihi zorunludur.' });
        }
        if (new Date(end_date) < new Date(start_date)) {
          return res.status(400).json({ error: 'Bitiş tarihi başlangıç tarihinden önce olamaz.' });
        }
        const inserted = await pool.query(
          `INSERT INTO memberships (member_id, package_type, start_date, end_date, frozen)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [memberId, package_type.trim(), start_date, end_date, Boolean(frozen)]
        );
        return res.json({ membership: inserted.rows[0] });
      }

      const current = currentRes.rows[0];
      const nextPackage = req.body.package_type !== undefined ? req.body.package_type.trim() : current.package_type;
      const nextStart = req.body.start_date !== undefined ? req.body.start_date : current.start_date;
      const nextEnd = req.body.end_date !== undefined ? req.body.end_date : current.end_date;
      const nextFrozen = req.body.frozen !== undefined ? Boolean(req.body.frozen) : current.frozen;

      if (new Date(nextEnd) < new Date(nextStart)) {
        return res.status(400).json({ error: 'Bitiş tarihi başlangıç tarihinden önce olamaz.' });
      }

      const updated = await pool.query(
        `UPDATE memberships
         SET package_type = $1, start_date = $2, end_date = $3, frozen = $4, updated_at = now()
         WHERE id = $5 RETURNING *`,
        [nextPackage, nextStart, nextEnd, nextFrozen, current.id]
      );

      res.json({ membership: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (SALON SAHİBİ) DAVET KODUNU YENİLE (ownership korumalı) =============
router.post(
  '/gym/:gymId/member/:memberId/reinvite',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  async (req, res, next) => {
    try {
      const { memberId, gymId } = req.params;
      if (!isValidUuid(memberId)) {
        return res.status(400).json({ error: 'Geçersiz üye kimliği.' });
      }

      const memberRes = await pool.query(
        'SELECT id, full_name, invite_used_at FROM members WHERE id = $1 AND gym_id = $2',
        [memberId, gymId]
      );
      if (memberRes.rows.length === 0) {
        return res.status(404).json({ error: 'Üye bu salonda bulunamadı.' });
      }
      if (memberRes.rows[0].invite_used_at) {
        return res.status(409).json({ error: 'Bu üye davet kodunu zaten kullanarak hesabını aktifleştirmiş.' });
      }

      const invite_code = await generateUniqueInviteCode(pool);
      const expiresAt = new Date(Date.now() + 72 * 3600 * 1000);

      await pool.query(
        `UPDATE members
         SET invite_code = $1, invite_code_expires_at = $2, updated_at = now()
         WHERE id = $3`,
        [invite_code, expiresAt, memberId]
      );

      res.json({
        member_id: memberId,
        full_name: memberRes.rows[0].full_name,
        invite_code,
        invite_expires_at: expiresAt,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (SALON SAHİBİ) ÜYE FOTOĞRAFINI YÜKLE / GÜNCELLE (ownership korumalı) =============
router.post(
  '/gym/:gymId/member/:memberId/photo',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  upload.single('photo'),
  async (req, res, next) => {
    try {
      const { memberId, gymId } = req.params;
      if (!isValidUuid(memberId)) {
        if (req.file) removeOldPhotoFile(`/uploads/${req.file.filename}`);
        return res.status(400).json({ error: 'Geçersiz üye kimliği.' });
      }
      if (!req.file) return res.status(400).json({ error: 'Fotoğraf yüklenmedi.' });

      const existing = await pool.query(
        'SELECT id, photo_url FROM members WHERE id = $1 AND gym_id = $2',
        [memberId, gymId]
      );
      if (existing.rows.length === 0) {
        removeOldPhotoFile(`/uploads/${req.file.filename}`);
        return res.status(404).json({ error: 'Üye bu salonda bulunamadı.' });
      }

      const oldPhotoUrl = existing.rows[0].photo_url;
      const photo_url = `/uploads/${req.file.filename}`;

      await pool.query(
        'UPDATE members SET photo_url = $1, updated_at = now() WHERE id = $2 AND gym_id = $3',
        [photo_url, memberId, gymId]
      );

      if (oldPhotoUrl && oldPhotoUrl !== photo_url) {
        removeOldPhotoFile(oldPhotoUrl);
      }

      res.json({ photo_url });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (SALON SAHİBİ) ÜYE FOTOĞRAF KİLİDİNİ SIFIRLA (üye yeniden yükleyebilsin) =============
router.delete(
  '/gym/:gymId/member/:memberId/photo',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  async (req, res, next) => {
    try {
      const { memberId, gymId } = req.params;
      if (!isValidUuid(memberId)) {
        return res.status(400).json({ error: 'Geçersiz üye kimliği.' });
      }

      const existing = await pool.query(
        'SELECT id, photo_url FROM members WHERE id = $1 AND gym_id = $2',
        [memberId, gymId]
      );
      if (existing.rows.length === 0) {
        return res.status(404).json({ error: 'Üye bu salonda bulunamadı.' });
      }

      await pool.query(
        'UPDATE members SET photo_url = NULL, updated_at = now() WHERE id = $1 AND gym_id = $2',
        [memberId, gymId]
      );

      removeOldPhotoFile(existing.rows[0].photo_url);
      res.json({ unlocked: true, member_id: memberId });
    } catch (err) {
      next(err);
    }
  }
);

// ============= (SALON SAHİBİ) ÜYE SİL (ownership korumalı) =============
router.delete(
  '/gym/:gymId/member/:memberId',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  async (req, res, next) => {
    try {
      const { memberId, gymId } = req.params;
      if (!isValidUuid(memberId)) {
        return res.status(400).json({ error: 'Geçersiz üye kimliği.' });
      }

      const deleted = await pool.query(
        'DELETE FROM members WHERE id = $1 AND gym_id = $2 RETURNING id, photo_url',
        [memberId, gymId]
      );
      if (deleted.rows.length === 0) {
        return res.status(404).json({ error: 'Üye bu salonda bulunamadı.' });
      }

      removeOldPhotoFile(deleted.rows[0].photo_url);
      res.json({ deleted: true, id: memberId });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
