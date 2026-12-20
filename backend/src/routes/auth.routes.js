const express = require('express');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const { pool } = require('../config/db');
const { signAccessToken, signRefreshToken, verifyRefreshToken } = require('../utils/jwt');
const { isValidUuid, normalizePhone } = require('../utils/token');
const { recordMemberDevice } = require('../utils/device');
const { authLimiter } = require('../middleware/rateLimiter');

const router = express.Router();
const SALT_ROUNDS = 12;

function handleValidation(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const firstMsg = errors.array()[0]?.msg;
    const message = firstMsg && firstMsg !== 'Invalid value' ? firstMsg : 'Geçersiz veri.';
    return res.status(400).json({ error: message, details: errors.array() });
  }
  next();
}

// ============= SALON SAHİBİ KAYIT =============
router.post(
  '/owner/register',
  authLimiter,
  [
    body('email').isEmail().withMessage('Geçerli bir e-posta girin.'),
    body('password').isLength({ min: 8 }).withMessage('Şifre en az 8 karakter olmalı.'),
    body('full_name').trim().notEmpty().withMessage('Ad soyad zorunlu.'),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const { email, password, full_name } = req.body;
      const normalizedEmail = email.trim().toLowerCase();

      const existing = await pool.query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Bu e-posta ile zaten bir hesap var.' });
      }

      const password_hash = await bcrypt.hash(password, SALT_ROUNDS);
      const result = await pool.query(
        `INSERT INTO users (email, password_hash, full_name)
         VALUES ($1, $2, $3) RETURNING id, email, full_name, created_at`,
        [normalizedEmail, password_hash, full_name.trim()]
      );

      const user = result.rows[0];
      const accessToken = signAccessToken({ id: user.id, role: 'owner', email: user.email });
      const refreshToken = signRefreshToken({ id: user.id, role: 'owner', email: user.email });

      res.status(201).json({ user, accessToken, refreshToken });
    } catch (err) {
      next(err);
    }
  }
);

// ============= SALON SAHİBİ GİRİŞ =============
router.post(
  '/owner/login',
  authLimiter,
  [
    body('email').isEmail().withMessage('Geçerli bir e-posta girin.'),
    body('password').notEmpty().withMessage('Şifre zorunlu.'),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const normalizedEmail = email.trim().toLowerCase();
      const result = await pool.query('SELECT * FROM users WHERE email = $1', [normalizedEmail]);

      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
      }

      const user = result.rows[0];
      const match = await bcrypt.compare(password, user.password_hash);
      if (!match) {
        return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
      }

      const accessToken = signAccessToken({ id: user.id, role: 'owner', email: user.email });
      const refreshToken = signRefreshToken({ id: user.id, role: 'owner', email: user.email });

      res.json({
        user: { id: user.id, email: user.email, full_name: user.full_name },
        accessToken,
        refreshToken,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============= ÜYE GİRİŞ (telefon + şifre; gym_id opsiyonel, çoklu salonda seçim sunar) =============
router.post(
  '/member/login',
  authLimiter,
  [
    body('phone_number').trim().notEmpty().withMessage('Telefon numarası zorunlu.'),
    body('password').notEmpty().withMessage('Şifre zorunlu.'),
    body('gym_id').optional({ values: 'falsy' }).isString(),
    body('device_fingerprint').optional({ values: 'falsy' }).isString(),
  ],
  handleValidation,
  async (req, res, next) => {
    try {
      const { phone_number, password, gym_id, device_fingerprint } = req.body;
      const cleanPhone = normalizePhone(phone_number);

      if (gym_id && !isValidUuid(gym_id)) {
        return res.status(400).json({ error: 'Geçersiz Salon ID formatı.' });
      }

      const params = [cleanPhone, phone_number.trim()];
      let gymClause = '';
      if (gym_id) {
        params.push(gym_id.trim());
        gymClause = `AND m.gym_id = $${params.length}`;
      }

      const result = await pool.query(
        `SELECT m.*, g.name AS gym_name
         FROM members m
         JOIN gyms g ON g.id = m.gym_id
         WHERE (m.phone_number = $1 OR m.phone_number = $2 OR regexp_replace(m.phone_number, '[\\s\\-().]', '', 'g') = $1)
           AND m.password_hash IS NOT NULL
           ${gymClause}
         ORDER BY m.created_at DESC`,
        params
      );

      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'Telefon numarası veya şifre hatalı.' });
      }

      const matchedMembers = [];
      for (const candidate of result.rows) {
        // eslint-disable-next-line no-await-in-loop
        const ok = await bcrypt.compare(password, candidate.password_hash);
        if (ok) matchedMembers.push(candidate);
      }

      if (matchedMembers.length === 0) {
        return res.status(401).json({ error: 'Telefon numarası veya şifre hatalı.' });
      }

      // Aynı telefon ve aynı şifre ile birden fazla salona kayıtlıysa salon seçimi iste
      if (!gym_id && matchedMembers.length > 1) {
        return res.json({
          requires_gym_selection: true,
          gyms: matchedMembers.map((m) => ({
            id: m.gym_id,
            name: m.gym_name,
          })),
        });
      }

      const member = matchedMembers[0];

      if (member.status === 'suspended') {
        return res.status(403).json({ error: 'Üyeliğiniz askıya alınmış. Lütfen salon ile iletişime geçin.' });
      }

      if (device_fingerprint) {
        await recordMemberDevice(pool, member.id, device_fingerprint);
      }

      const accessToken = signAccessToken({ id: member.id, role: 'member', gym_id: member.gym_id });
      const refreshToken = signRefreshToken({ id: member.id, role: 'member', gym_id: member.gym_id });

      res.json({
        member: {
          id: member.id,
          full_name: member.full_name,
          gym_id: member.gym_id,
          gym_name: member.gym_name,
        },
        accessToken,
        refreshToken,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============= TOKEN YENİLEME =============
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(400).json({ error: 'refreshToken zorunlu.' });

    const decoded = verifyRefreshToken(refreshToken);

    if (decoded.role === 'owner') {
      const u = await pool.query('SELECT id, email FROM users WHERE id = $1', [decoded.id]);
      if (u.rows.length === 0) {
        return res.status(401).json({ error: 'Kullanıcı bulunamadı.' });
      }
      const accessToken = signAccessToken({
        id: u.rows[0].id,
        role: 'owner',
        email: u.rows[0].email,
      });
      return res.json({ accessToken });
    }

    if (decoded.role === 'member') {
      const m = await pool.query('SELECT id, gym_id, status FROM members WHERE id = $1', [decoded.id]);
      if (m.rows.length === 0 || m.rows[0].status === 'suspended') {
        return res.status(401).json({ error: 'Üyelik aktif değil.' });
      }
      const accessToken = signAccessToken({
        id: m.rows[0].id,
        role: 'member',
        gym_id: m.rows[0].gym_id,
      });
      return res.json({ accessToken });
    }

    return res.status(401).json({ error: 'Geçersiz oturum rolü.' });
  } catch (err) {
    return res.status(401).json({ error: 'Geçersiz veya süresi dolmuş refresh token.' });
  }
});

module.exports = router;
