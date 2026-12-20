// Demo / test verisi oluşturma betiği.
// Kullanım: npm run seed
require('dotenv').config();
const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { generateRandomToken } = require('../utils/token');

const SALT_ROUNDS = 12;

async function seed() {
  try {
    console.log('🌱 Deneme hesapları oluşturuluyor...');

    // 1) Demo Salon Sahibi
    const ownerHash = await bcrypt.hash('password123', SALT_ROUNDS);
    const ownerRes = await pool.query(
      `INSERT INTO users (email, password_hash, full_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
       RETURNING id, email, full_name`,
      ['demo@salon.com', ownerHash, 'Emre Aydınlı (Demo Salon Sahibi)']
    );
    const owner = ownerRes.rows[0];

    // 2) Demo Salon
    let gymRes = await pool.query('SELECT * FROM gyms WHERE owner_id = $1 LIMIT 1', [owner.id]);
    let gym;
    if (gymRes.rows.length === 0) {
      const insertedGym = await pool.query(
        `INSERT INTO gyms (owner_id, name, latitude, longitude, allowed_radius_meters, duplicate_check_minutes, qr_token)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [owner.id, 'Merkez Fitness & Gym', 41.0082, 28.9784, 500, 5, generateRandomToken(24)]
      );
      gym = insertedGym.rows[0];
    } else {
      gym = gymRes.rows[0];
    }

    const today = new Date().toISOString().slice(0, 10);
    const nextMonth = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);

    // 3) Aktif Demo Üye (doğrudan giriş yapabilir)
    const memberHash = await bcrypt.hash('123456', SALT_ROUNDS);
    const activeMemberRes = await pool.query(
      `INSERT INTO members (gym_id, full_name, phone_number, password_hash, status, invite_used_at)
       VALUES ($1, $2, $3, $4, 'active', now())
       ON CONFLICT (gym_id, phone_number) DO UPDATE SET password_hash = EXCLUDED.password_hash, status = 'active'
       RETURNING id`,
      [gym.id, 'Ali Yılmaz (Demo Üye)', '05551234567', memberHash]
    );
    const activeMemberId = activeMemberRes.rows[0].id;

    const existingMs = await pool.query('SELECT id FROM memberships WHERE member_id = $1', [activeMemberId]);
    if (existingMs.rows.length === 0) {
      await pool.query(
        `INSERT INTO memberships (member_id, package_type, start_date, end_date)
         VALUES ($1, 'Aylık', $2, $3)`,
        [activeMemberId, today, nextMonth]
      );
    }

    // 4) Davet Kodu Bekleyen Demo Üye (/member/register testi için)
    const inviteExpires = new Date(Date.now() + 72 * 3600 * 1000);
    const invitedMemberRes = await pool.query(
      `INSERT INTO members (gym_id, full_name, phone_number, invite_code, invite_code_expires_at, status)
       VALUES ($1, $2, $3, 'DEMO2026', $4, 'invited')
       ON CONFLICT (gym_id, phone_number) DO NOTHING
       RETURNING id`,
      [gym.id, 'Ayşe Kaya (Davetli Üye)', '05559876543', inviteExpires]
    );
    if (invitedMemberRes.rows.length > 0) {
      await pool.query(
        `INSERT INTO memberships (member_id, package_type, start_date, end_date)
         VALUES ($1, '3 Aylık', $2, $3)`,
        [invitedMemberRes.rows[0].id, today, nextMonth]
      );
    }

    console.log('✅ Deneme hesapları hazır:');
    console.log('   Salon Sahibi -> E-posta: demo@salon.com | Şifre: password123');
    console.log('   Aktif Üye    -> Telefon: 05551234567    | Şifre: 123456');
    console.log('   Davet Kodu   -> DEMO2026');
  } catch (err) {
    console.error('❌ Seed hatası:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

seed();
