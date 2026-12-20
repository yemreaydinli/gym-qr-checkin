const express = require('express');
const QRCode = require('qrcode');
const { body, validationResult } = require('express-validator');
const { pool } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { requireGymOwnership } = require('../middleware/ownership');
const { generateRandomToken } = require('../utils/token');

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

// ============= SALON OLUŞTUR =============
router.post(
  '/',
  authenticate,
  requireRole('owner'),
  [
    body('name').trim().notEmpty().withMessage('Salon adı zorunlu.'),
    body('latitude').isFloat({ min: -90, max: 90 }).withMessage('Geçerli bir enlem (-90 ile 90 arası) girin.'),
    body('longitude').isFloat({ min: -180, max: 180 }).withMessage('Geçerli bir boylam (-180 ile 180 arası) girin.'),
    body('allowed_radius_meters').optional().isInt({ min: 5, max: 5000 }).withMessage('GPS yarıçapı 5 ile 5000 metre arasında olmalı.'),
    body('duplicate_check_minutes').optional().isInt({ min: 0, max: 1440 }).withMessage('Mükerrer bekleme süresi 0 ile 1440 dakika arasında olmalı.'),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const defaultDup = Number(process.env.DEFAULT_DUPLICATE_CHECK_MINUTES) || 5;
      const {
        name,
        latitude,
        longitude,
        allowed_radius_meters = 100,
        duplicate_check_minutes = defaultDup,
      } = req.body;

      const qr_token = generateRandomToken(24);

      const result = await pool.query(
        `INSERT INTO gyms (owner_id, name, latitude, longitude, allowed_radius_meters, duplicate_check_minutes, qr_token)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [req.user.id, name.trim(), latitude, longitude, allowed_radius_meters, duplicate_check_minutes, qr_token]
      );

      res.status(201).json({ gym: result.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

// ============= BENİM SALONLARIM =============
router.get('/mine', authenticate, requireRole('owner'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT g.*,
              (SELECT COUNT(*)::int FROM members m WHERE m.gym_id = g.id) AS member_count,
              (SELECT COUNT(*)::int FROM checkins c WHERE c.gym_id = g.id AND c.result = 'success' AND c."timestamp"::date = CURRENT_DATE) AS today_checkins
       FROM gyms g
       WHERE g.owner_id = $1
       ORDER BY g.created_at DESC`,
      [req.user.id]
    );
    res.json({ gyms: result.rows });
  } catch (err) {
    next(err);
  }
});

// ============= QR TOKEN'DAN SALON BUL (üye tarafı, herkese açık - sadece temel bilgi döner) =============
router.get('/resolve/:qrToken', async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, name, is_active FROM gyms WHERE qr_token = $1',
      [req.params.qrToken]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Geçersiz QR kod.' });
    }

    res.json({ gym: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// ============= SALON DETAYI (ownership korumalı) =============
router.get('/:gymId', authenticate, requireRole('owner'), requireGymOwnership, async (req, res, next) => {
  try {
    res.json({ gym: req.gym });
  } catch (err) {
    next(err);
  }
});

// ============= SALON AYARLARINI GÜNCELLE (ownership korumalı) =============
router.patch(
  '/:gymId',
  authenticate,
  requireRole('owner'),
  requireGymOwnership,
  [
    body('name').optional().trim().notEmpty().withMessage('Salon adı boş olamaz.'),
    body('latitude').optional().isFloat({ min: -90, max: 90 }).withMessage('Geçerli bir enlem girin.'),
    body('longitude').optional().isFloat({ min: -180, max: 180 }).withMessage('Geçerli bir boylam girin.'),
    body('allowed_radius_meters').optional().isInt({ min: 5, max: 5000 }).withMessage('GPS yarıçapı 5-5000m arasında olmalı.'),
    body('duplicate_check_minutes').optional().isInt({ min: 0, max: 1440 }).withMessage('Mükerrer bekleme 0-1440dk arasında olmalı.'),
    body('is_active').optional().isBoolean(),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const fields = ['name', 'latitude', 'longitude', 'allowed_radius_meters', 'duplicate_check_minutes', 'is_active'];
      const updates = [];
      const values = [];
      let idx = 1;

      for (const field of fields) {
        if (req.body[field] !== undefined) {
          updates.push(`${field} = $${idx++}`);
          values.push(field === 'name' ? String(req.body[field]).trim() : req.body[field]);
        }
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'Güncellenecek alan bulunamadı.' });
      }

      values.push(req.params.gymId);
      const result = await pool.query(
        `UPDATE gyms SET ${updates.join(', ')}, updated_at = now() WHERE id = $${idx} RETURNING *`,
        values
      );

      res.json({ gym: result.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

// ============= SABİT QR KODU PNG OLARAK GÖRÜNTÜLE / İNDİR (ownership korumalı) =============
router.get('/:gymId/qr', authenticate, requireRole('owner'), requireGymOwnership, async (req, res, next) => {
  try {
    if (!req.gym.qr_token) {
      return res.status(500).json({ error: 'Salon QR anahtarı bulunamadı.' });
    }
    // QR içeriği doğrudan gym_id değil, tahmin edilemez qr_token'dır.
    const qrPayload = JSON.stringify({ t: req.gym.qr_token });
    const pngBuffer = await QRCode.toBuffer(qrPayload, { width: 512, margin: 2 });
    res.set('Content-Type', 'image/png');
    const disposition = req.query.inline === '1'
      ? 'inline'
      : `attachment; filename="gym-qr-${req.params.gymId}.png"`;
    res.set('Content-Disposition', disposition);
    res.send(pngBuffer);
  } catch (err) {
    next(err);
  }
});

// ============= QR KODUNU YENİLE (sızdırılma / güvenlik durumunda eski QR'ı geçersiz kılar) =============
router.post('/:gymId/regenerate-qr', authenticate, requireRole('owner'), requireGymOwnership, async (req, res, next) => {
  try {
    const newToken = generateRandomToken(24);
    const result = await pool.query(
      'UPDATE gyms SET qr_token = $1, updated_at = now() WHERE id = $2 RETURNING *',
      [newToken, req.params.gymId]
    );
    res.json({ gym: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
