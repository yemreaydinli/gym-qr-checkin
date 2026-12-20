# Spor Salonu QR Giriş Kontrol Sistemi

Proje ana hattı (v4) doğrultusunda kodlanmış, uçtan uca çalışan QR tabanlı spor salonu giriş kontrol uygulaması. Ek donanım (turnike/kart okuyucu) olmadan, sabit bir QR kod + telefon konumu ile üyelik doğrulaması yapar.

## Klasör yapısı

```
gym-qr-checkin/
├── backend/            Node.js + Express + PostgreSQL (veya gömülü PGlite) + Socket.io API
├── frontend/           React (Vite) + PWA — salon sahibi paneli ve üye uygulaması
├── docker-compose.yml  İsteğe bağlı yerel PostgreSQL konteyneri
└── package.json        Kök dizin yardımcı komutları
```

## Mimari özet

- **Multi-tenant izolasyon**: her yönetim isteği `owner_id === gym.owner_id` kontrolünden geçer (`backend/src/middleware/ownership.js`).
- **Tahmin edilemez QR**: QR kod içeriği doğrudan `gym_id` değil, rastgele üretilen ve gerektiğinde yenilenebilen (`regenerate-qr`) `qr_token` değeridir.
- **Konum doğrulama**: Haversine mesafe formülü + GPS `accuracy` doğrulaması (`backend/src/routes/checkin.routes.js`).
- **Otomatik üyelik durumu**: paket tarih aralığı ve dondurma (`frozen`) durumuna göre backend'de dinamik hesaplanır (`active`, `frozen`, `upcoming`, `expired`).
- **Mükerrer giriş engeli**: salon bazlı ayarlanabilir bekleme süresi (varsayılan 5 dk).
- **Çoklu cihaz risk sinyali**: üyelerin giriş yaptığı cihaz parmak izleri (`member_devices`) kaydedilir; otomatik engelleme yapmadan birden fazla cihaz kullanan üyeler canlı ekranda ve üye listesinde uyarı rozetiyle gösterilir.
- **Canlı ekran**: Socket.io ile `gym:{id}` odasına anlık yayın — yalnızca ilgili salon sahibi JWT doğrulamasıyla kendi salonunun odasına katılabilir.
- **Kapsamlı kayıt**: tüm başarılı/başarısız denemeler `checkins` tablosunda `result` alanıyla tutulur (`success`, `failed_out_of_range`, `failed_low_accuracy`, `failed_expired_membership`, `duplicate`, `failed_wrong_gym`, `failed_invalid_qr`, `failed_suspended`).

## Hızlı Kurulum (Harici PostgreSQL Kurmadan — Gömülü PGlite ile)

Bilgisayarınızda PostgreSQL kurulu olmasa bile gömülü PostgreSQL motoru (`@electric-sql/pglite`) ile doğrudan çalıştırabilirsiniz:

### 1. Backend
```bash
cd backend
cp .env.example .env      # Varsayılan olarak pglite://./data/pglite ayarlıdır
npm install
npm run migrate           # Veritabanı şemasını oluşturur
npm run dev               # http://localhost:4000
```

> Harici bir PostgreSQL (yerel sunucu, Docker Compose veya Railway/Neon/Supabase) kullanmak isterseniz `.env` içindeki `DATABASE_URL` değerini `postgresql://kullanici:sifre@localhost:5432/qr_gym_db` olarak değiştirmeniz yeterlidir. Üretim ortamında `JWT_ACCESS_SECRET` ve `JWT_REFRESH_SECRET` değerlerini güçlü rastgele değerlerle güncelleyin.

### 2. Frontend
```bash
cd frontend
cp .env.example .env      # VITE_API_URL=http://localhost:4000
npm install
npm run dev               # http://localhost:5173
```

### Otomatik Entegrasyon Testleri
```bash
cd backend
npm test
```

## Kullanım akışı (uçtan uca test)

1. `/owner/register` → salon sahibi hesabı oluşturun.
2. Dashboard'dan **+ Yeni salon** → salon adı, konum ve GPS yarıçapı girin (**Mevcut konumumu kullan** ile otomatik doldurabilirsiniz).
3. Salon sayfasında **Ayarlar & QR** sekmesinden sabit QR kodunu önizleyin veya PNG olarak indirin.
4. **Üye Davet Et** sekmesinden üye bilgilerini ve paket tarihini girip tek kullanımlık davet kodu oluşturun.
5. Üye ekranında `/member/register` → davet kodu ve şifre ile hesabı aktifleştirin (sonraki girişlerde `/member/login` üzerinden yalnızca telefon numarası ve şifre yeterlidir).
6. Üye ana ekranından **QR okut ve giriş yap** → kamera ile (veya masaüstünde **Görselden QR okut** seçeneğiyle) QR kodu okutun ve konum izni verin.
7. Salon sahibi ekranındaki **Canlı Ekran** sekmesinde giriş sonucu anlık olarak belirir.
