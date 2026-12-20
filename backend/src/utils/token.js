const crypto = require('crypto');

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Tahmin edilemez, URL güvenli rastgele token üretir (QR ve davet kodları için). */
function generateRandomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** İnsan tarafından kolay okunabilir, karışıklık yaratmayan sabit 8 karakterli davet kodu üretir. */
function generateInviteCode(length = 8) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += INVITE_ALPHABET[crypto.randomInt(0, INVITE_ALPHABET.length)];
  }
  return code;
}

/** UUID format doğrulaması (geçersiz UUID'lerin PostgreSQL 22P02 hatası üretmesini önler). */
function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/** Telefon numarasındaki boşluk, tire ve parantezleri temizleyerek tutarlı biçime getirir. */
function normalizePhone(phone) {
  if (typeof phone !== 'string') return '';
  return phone.trim().replace(/[\s\-().]/g, '');
}

module.exports = {
  generateRandomToken,
  generateInviteCode,
  isValidUuid,
  normalizePhone,
};
