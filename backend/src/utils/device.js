/**
 * Üye cihaz parmak izi (fingerprint) kaydı — proje ana hattı madde 7 doğrultusunda
 * otomatik engelleme yapmaz, çoklu cihaz paylaşımını salon sahibine risk sinyali olarak sunar.
 */
async function recordMemberDevice(db, memberId, rawFingerprint) {
  if (!memberId || typeof rawFingerprint !== 'string') {
    const countRes = await db.query(
      'SELECT COUNT(*)::int AS cnt FROM member_devices WHERE member_id = $1 AND is_active = true',
      [memberId]
    );
    return { device_count: countRes.rows[0]?.cnt || 0, is_new_device: false };
  }

  const fingerprint = rawFingerprint.trim().slice(0, 255);
  if (!fingerprint) {
    return { device_count: 0, is_new_device: false };
  }

  const existing = await db.query(
    'SELECT id FROM member_devices WHERE member_id = $1 AND device_fingerprint = $2',
    [memberId, fingerprint]
  );
  const isNewDevice = existing.rows.length === 0;

  await db.query(
    `INSERT INTO member_devices (member_id, device_fingerprint, last_login_at, is_active)
     VALUES ($1, $2, now(), true)
     ON CONFLICT (member_id, device_fingerprint)
     DO UPDATE SET last_login_at = now(), is_active = true`,
    [memberId, fingerprint]
  );

  const countRes = await db.query(
    'SELECT COUNT(*)::int AS cnt FROM member_devices WHERE member_id = $1 AND is_active = true',
    [memberId]
  );

  return {
    device_count: countRes.rows[0]?.cnt || 1,
    is_new_device: isNewDevice,
  };
}

module.exports = { recordMemberDevice };
