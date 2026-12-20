// Uçtan uca API + Socket.io entegrasyon testleri (bellek içi gerçek PostgreSQL / PGlite üzerinde çalışır)
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'memory://';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_very_long_1234567890';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_very_long_0987654321';
process.env.CLIENT_ORIGIN = '*';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let ClientIO;
try {
  ({ io: ClientIO } = require('socket.io-client'));
} catch {
  ({ io: ClientIO } = require('../../frontend/node_modules/socket.io-client'));
}

const { pool } = require('../src/config/db');
const { server } = require('../src/server');

let baseUrl = '';
let owner1Token = '';
let owner2Token = '';
let gym1 = null;
let gym2 = null;
let inviteCode = '';
let memberToken = '';
let memberRefreshToken = '';
let memberId = '';

test.before(async () => {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'src', 'db', 'schema.sql'), 'utf8');
  await pool.query(schema);

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function api(method, urlPath, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, data };
}

test('1. Sağlık kontrolü çalışır ve cross-origin görsel başlığı açıktır', async () => {
  const res = await api('GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.status, 'ok');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
});

test('2. Salon sahipleri kayıt olabilir ve kendi salonlarını oluşturabilir', async () => {
  const reg1 = await api('POST', '/api/auth/owner/register', {
    body: { email: 'owner1@example.com', password: 'password123', full_name: 'Ahmet Yılmaz' },
  });
  assert.equal(reg1.status, 201);
  owner1Token = reg1.data.accessToken;

  const reg2 = await api('POST', '/api/auth/owner/register', {
    body: { email: 'owner2@example.com', password: 'password123', full_name: 'Mehmet Kaya' },
  });
  assert.equal(reg2.status, 201);
  owner2Token = reg2.data.accessToken;

  const g1 = await api('POST', '/api/gyms', {
    token: owner1Token,
    body: {
      name: 'Merkez Spor Salonu',
      latitude: 41.0082,
      longitude: 28.9784,
      allowed_radius_meters: 100,
      duplicate_check_minutes: 5,
    },
  });
  assert.equal(g1.status, 201);
  assert.ok(g1.data.gym.qr_token);
  gym1 = g1.data.gym;

  const g2 = await api('POST', '/api/gyms', {
    token: owner2Token,
    body: {
      name: 'Başka Salon',
      latitude: 39.9334,
      longitude: 32.8597,
      allowed_radius_meters: 100,
      duplicate_check_minutes: 5,
    },
  });
  assert.equal(g2.status, 201);
  gym2 = g2.data.gym;
});

test('3. Multi-tenant sahiplik kontrolü ve QR üretimi tam salon verisiyle çalışır', async () => {
  // Salon 1 detayında tüm alanlar (name, qr_token, vb.) eksiksiz gelmeli
  const detail = await api('GET', `/api/gyms/${gym1.id}`, { token: owner1Token });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.gym.name, 'Merkez Spor Salonu');
  assert.equal(detail.data.gym.qr_token, gym1.qr_token);

  // Salon 2 sahibi, Salon 1 verisine erişememeli (403)
  const forbidden = await api('GET', `/api/gyms/${gym1.id}`, { token: owner2Token });
  assert.equal(forbidden.status, 403);

  // Geçersiz UUID 500 yerine 400 dönmeli
  const badUuid = await api('GET', '/api/gyms/gecersiz-id', { token: owner1Token });
  assert.equal(badUuid.status, 400);

  // QR PNG indirme boş JSON değil geçerli PNG dönmeli
  const qrRes = await api('GET', `/api/gyms/${gym1.id}/qr`, { token: owner1Token });
  assert.equal(qrRes.status, 200);
  assert.equal(qrRes.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.isBuffer(qrRes.data) && qrRes.data.length > 200);
});

test('4. Üye daveti, davet koduyla kayıt ve Salon ID olmadan telefonla giriş çalışır', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const nextMonth = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);

  const inv = await api('POST', `/api/members/gym/${gym1.id}/invite`, {
    token: owner1Token,
    body: {
      full_name: 'Zeynep Demir',
      phone_number: '0555 111 22 33',
      package_type: 'Aylık',
      start_date: today,
      end_date: nextMonth,
    },
  });
  assert.equal(inv.status, 201);
  assert.equal(inv.data.invite_code.length, 8);
  inviteCode = inv.data.invite_code;
  memberId = inv.data.member.id;

  // Davet koduyla kayıt
  const reg = await api('POST', '/api/members/register', {
    body: {
      invite_code: inviteCode,
      password: 'uyesifre',
      device_fingerprint: 'fp_device_1',
    },
  });
  assert.equal(reg.status, 201);
  memberToken = reg.data.accessToken;
  memberRefreshToken = reg.data.refreshToken;

  // Salon ID vermeden sadece telefon + şifre ile giriş
  const login = await api('POST', '/api/auth/member/login', {
    body: {
      phone_number: '05551112233',
      password: 'uyesifre',
      device_fingerprint: 'fp_device_2',
    },
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.member.gym_id, gym1.id);

  // Profil ve DATE formatı ('YYYY-MM-DD') kontrolü
  const me = await api('GET', '/api/members/me', { token: memberToken });
  assert.equal(me.status, 200);
  assert.equal(me.data.membership.start_date, today);
  assert.equal(me.data.membership.computed_status, 'active');
});

test('5. Check-in senaryoları, canlı Socket.io yayını, mükerrer engel ve dondurma/askıya alma çalışır', async () => {
  // Salon 1 sahibi Socket.io canlı odasına katılır
  const liveEvents = [];
  const socket = ClientIO(baseUrl, { transports: ['websocket'] });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket timeout')), 5000);
    socket.on('connect', () => {
      socket.emit('join-gym-room', { gymId: gym1.id, token: owner1Token });
    });
    socket.on('joined-gym-room', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on('checkin-result', (ev) => liveEvents.push(ev));
  });

  try {
    // 5a. Geçersiz QR okutma 500 çökmesi yerine 404 dönmeli
    const badQr = await api('POST', '/api/checkins', {
      token: memberToken,
      body: { qr_token: 'olmayan_token_123', latitude: 41.0082, longitude: 28.9784, accuracy: 15 },
    });
    assert.equal(badQr.status, 404);
    assert.equal(badQr.data.checkin.result, 'failed_invalid_qr');

    // 5b. Yanlış salonun QR kodunu okutma -> 403 failed_wrong_gym
    const wrongGym = await api('POST', '/api/checkins', {
      token: memberToken,
      body: { qr_token: gym2.qr_token, latitude: 41.0082, longitude: 28.9784, accuracy: 15 },
    });
    assert.equal(wrongGym.status, 403);
    assert.equal(wrongGym.data.checkin.result, 'failed_wrong_gym');

    // 5c. Düşük GPS doğruluğu -> 400 failed_low_accuracy
    const lowAcc = await api('POST', '/api/checkins', {
      token: memberToken,
      body: { qr_token: gym1.qr_token, latitude: 41.0082, longitude: 28.9784, accuracy: 500 },
    });
    assert.equal(lowAcc.status, 400);
    assert.equal(lowAcc.data.checkin.result, 'failed_low_accuracy');

    // 5d. Salon yarıçapı dışı -> 400 failed_out_of_range
    const outRange = await api('POST', '/api/checkins', {
      token: memberToken,
      body: { qr_token: gym1.qr_token, latitude: 41.0200, longitude: 28.9900, accuracy: 15 },
    });
    assert.equal(outRange.status, 400);
    assert.equal(outRange.data.checkin.result, 'failed_out_of_range');

    // 5e. Başarılı giriş (2. farklı cihazla -> device_count >= 2 risk sinyali)
    const okCheckin = await api('POST', '/api/checkins', {
      token: memberToken,
      body: {
        qr_token: gym1.qr_token,
        latitude: 41.00825,
        longitude: 28.97845,
        accuracy: 12,
        device_fingerprint: 'fp_device_2',
      },
    });
    assert.equal(okCheckin.status, 201);
    assert.equal(okCheckin.data.checkin.result, 'success');
    assert.equal(okCheckin.data.device_count, 2);
    assert.equal(okCheckin.data.gym_name, 'Merkez Spor Salonu');
    assert.ok(okCheckin.data.days_remaining >= 1);

    // 5f. Mükerrer giriş -> 429 duplicate
    const dupCheckin = await api('POST', '/api/checkins', {
      token: memberToken,
      body: { qr_token: gym1.qr_token, latitude: 41.00825, longitude: 28.97845, accuracy: 12 },
    });
    assert.equal(dupCheckin.status, 429);
    assert.equal(dupCheckin.data.checkin.result, 'duplicate');

    // 5g. Mükerrer beklemeyi 0 dk yapıp üyeliği dondur -> 403 failed_expired_membership
    await api('PATCH', `/api/gyms/${gym1.id}`, {
      token: owner1Token,
      body: { duplicate_check_minutes: 0 },
    });
    const freezeRes = await api('PATCH', `/api/members/gym/${gym1.id}/member/${memberId}/membership`, {
      token: owner1Token,
      body: { frozen: true },
    });
    assert.equal(freezeRes.status, 200);
    assert.equal(freezeRes.data.membership.frozen, true);

    const frozenCheckin = await api('POST', '/api/checkins', {
      token: memberToken,
      body: { qr_token: gym1.qr_token, latitude: 41.00825, longitude: 28.97845, accuracy: 12 },
    });
    assert.equal(frozenCheckin.status, 403);
    assert.equal(frozenCheckin.data.checkin.result, 'failed_expired_membership');

    // Socket üzerinden canlı olayların ulaştığını doğrula
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(liveEvents.some((e) => e.result === 'success' && e.device_count === 2));
  } finally {
    socket.disconnect();
  }
});

test('6. Refresh token, QR yenileme ve üye listesinde cihaz sayısı raporlama çalışır', async () => {
  const ref = await api('POST', '/api/auth/refresh', {
    body: { refreshToken: memberRefreshToken },
  });
  assert.equal(ref.status, 200);
  assert.ok(ref.data.accessToken);

  const membersRes = await api('GET', `/api/members/gym/${gym1.id}`, { token: owner1Token });
  assert.equal(membersRes.status, 200);
  assert.equal(membersRes.data.members[0].device_count, 2);

  const regen = await api('POST', `/api/gyms/${gym1.id}/regenerate-qr`, { token: owner1Token });
  assert.equal(regen.status, 200);
  assert.notEqual(regen.data.gym.qr_token, gym1.qr_token);
});

test('7. İlk fotoğraf yüklemesinden sonra üye fotoğrafı kilitlenir, sadece salon sahibi sıfırlayabilir', async () => {
  // 1x1 geçerli PNG
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );

  async function uploadMemberPhoto(token, urlPath) {
    const form = new FormData();
    form.append('photo', new Blob([tinyPng], { type: 'image/png' }), 'avatar.png');
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    return { status: res.status, data: await res.json() };
  }

  // Üyenin ilk fotoğraf yüklemesi başarılı olmalı ve kilitlenmeli
  const firstUpload = await uploadMemberPhoto(memberToken, '/api/members/me/photo');
  assert.equal(firstUpload.status, 200);
  assert.equal(firstUpload.data.photo_locked, true);

  // Üye ikinci kez değiştirmeye çalıştığında 403 almalı
  const secondUpload = await uploadMemberPhoto(memberToken, '/api/members/me/photo');
  assert.equal(secondUpload.status, 403);

  // Salon sahibi kilidi açabilmeli
  const unlock = await api('DELETE', `/api/members/gym/${gym1.id}/member/${memberId}/photo`, {
    token: owner1Token,
  });
  assert.equal(unlock.status, 200);
  assert.equal(unlock.data.unlocked, true);

  // Kilit açıldıktan sonra üye tekrar yükleyebilmeli
  const afterUnlock = await uploadMemberPhoto(memberToken, '/api/members/me/photo');
  assert.equal(afterUnlock.status, 200);

  // Test dosyasını temizle
  await api('DELETE', `/api/members/gym/${gym1.id}/member/${memberId}/photo`, { token: owner1Token });
});
