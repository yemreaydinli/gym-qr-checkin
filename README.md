# Spor Salonu QR Giriş Kontrol Sistemi

Proje ana hattı (v4) doğrultusunda kodlanmış, uçtan uca çalışan QR tabanlı spor salonu giriş kontrol uygulaması. Ek donanım (turnike/kart okuyucu) maliyeti olmadan, sabit bir QR kod + telefon konumu + sesli/görsel banko doğrulaması ile üyelik kontrolü yapar.

## Klasör yapısı

```
gym-qr-checkin/
├── backend/            Node.js + Express + PostgreSQL (veya gömülü PGlite) + Socket.io API
├── frontend/           React (Vite) + PWA — salon sahibi paneli ve üye uygulaması
├── docker-compose.yml  İsteğe bağlı yerel PostgreSQL konteyneri
└── package.json        Kök dizin yardımcı komutları
```

## Mimari ve Öne Çıkan Özellikler

- **Multi-tenant izolasyon**: her yönetim isteği `owner_id === gym.owner_id` kontrolünden geçer (`backend/src/middleware/ownership.js`).
- **Tahmin edilemez ve yenilenebilir QR**: QR kod içeriği doğrudan `gym_id` değil, rastgele üretilen ve sızdırılma durumunda tek tıkla yenilenebilen (`regenerate-qr`) `qr_token` değeridir.
- **Konum doğrulama**: Haversine mesafe formülü + GPS `accuracy` doğrulaması (`backend/src/routes/checkin.routes.js`).
- **Sesli Onay / Uyarı (Turnike Sesi)**: Canlı ekranda başarılı girişlerde yükselen onay tonu, süresi dolmuş/reddedilen girişlerde dikkat çekici uyarı sesi çalar; salon sahibinin sürekli ekrana bakma zorunluluğunu ortadan kaldırır.
- **Tam Ekran Banko / Kiosk Modu**: Resepsiyon ekranı için tek tıkla tam ekran moduna geçer; kapıdan biri QR okuttuğunda ekran büyük üye fotoğrafı, kalan gün sayısı ve yeşil/kırmızı durum rengiyle aydınlanır (3–4 metreden göz ucuyla kontrol).
- **İlk Yükleme Sonrası Fotoğraf Kilidi**: Üye profil fotoğrafını ilk kez yükledikten sonra fotoğraf kilitlenir; sonraki değişiklikleri veya kilit sıfırlamasını yalnızca salon sahibi yapabilir. Böylece hesabın başkasına devredilip fotoğraf değiştirilmesi engellenir.
- **Canlı Saatli "Göster-Geç" Onay Kartı**: Üye QR okuttuğunda telefonunda saliseli canlı akan saat ve 60 saniyelik geri sayım çubuğu içeren hareketli onay kartı açılır (ekran görüntüsüyle taklit edilemez).
- **Otomatik üyelik durumu**: paket tarih aralığı ve dondurma (`frozen`) durumuna göre backend'de dinamik hesaplanır (`active`, `frozen`, `upcoming`, `expired`) ve kalan gün sayısı (`days_remaining`) raporlanır.
- **Mükerrer giriş engeli**: salon bazlı ayarlanabilir bekleme süresi (varsayılan 5 dk).
- **Çoklu cihaz risk sinyali**: üyelerin giriş yaptığı cihaz parmak izleri (`member_devices`) kaydedilir; otomatik engelleme yapmadan birden fazla cihaz kullanan üyeler canlı ekranda ve üye listesinde `⚠ X cihaz` rozetiyle gösterilir.
- **Canlı ekran (Socket.io)**: `gym:{id}` odasına anlık yayın — yalnızca ilgili salon sahibi JWT doğrulamasıyla kendi salonunun odasına katılabilir.
- **Kapsamlı kayıt**: tüm başarılı/başarısız denemeler `checkins` tablosunda `result` alanıyla tutulur (`success`, `failed_out_of_range`, `failed_low_accuracy`, `failed_expired_membership`, `duplicate`, `failed_wrong_gym`, `failed_invalid_qr`, `failed_suspended`).

## Hızlı Kurulum (Harici PostgreSQL Kurmadan — Gömülü PGlite ile)

Bilgisayarınızda PostgreSQL kurulu olmasa bile gömülü PostgreSQL motoru (`@electric-sql/pglite`) ile doğrudan çalıştırabilirsiniz:

### 1. Backend
```bash
cd backend
cp .env.example .env      # Varsayılan olarak pglite://./data/pglite ayarlıdır
npm install
npm run migrate           # Veritabanı şemasını oluşturur
npm run seed              # Deneme hesaplarını yükler (isteğe bağlı)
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

## Deneme Hesapları (Demo Verisi)

`cd backend && npm run seed` komutunu çalıştırdığınızda aşağıdaki hazır test hesapları oluşturulur:

| Rol | Giriş Adresi | Kullanıcı / Telefon | Şifre / Kod | Not |
| :--- | :--- | :--- | :--- | :--- |
| **Salon Sahibi** | `/owner/login` | `demo@salon.com` | `password123` | `Merkez Fitness & Gym` salonu tanımlıdır |
| **Aktif Üye** | `/member/login` | `05551234567` | `123456` | Aylık aktif paketi tanımlıdır |
| **Davetli Üye** | `/member/register` | Davet Kodu: `DEMO2026` | *(Kayıtta belirlenir)* | Yeni üye kayıt akışını denemek için |

> **Yerel Konum İpucu:** QR okutma testini kendi bilgisayarınızdan/telefonunuzdan yaparken mesafe sınırına takılmamak için Salon Sahibi panelinde **Ayarlar & QR** sekmesine girip **"📍 Mevcut konumumu kullan"** butonuna basarak salon konumunu bulunduğunuz konuma güncelleyebilirsiniz.

## Kullanım Akışı (Uçtan Uca)

1. `/owner/register` → salon sahibi hesabı oluşturun (veya demo hesabıyla giriş yapın).
2. Dashboard'dan **+ Yeni salon** → salon adı, konum ve GPS yarıçapı girin.
3. Salon sayfasında **Ayarlar & QR** sekmesinden sabit QR kodunu önizleyin veya PNG olarak indirin.
4. **Canlı Ekran** sekmesinde **🔊 Sesli uyarı**'yı açık tutun ve resepsiyon ekranı için **🖥️ Tam Ekran Banko Modu**'nu başlatın.
5. **Üye Davet Et** sekmesinden üye bilgilerini ve paket tarihini girip tek kullanımlık davet kodu oluşturun.
6. Üye ekranında `/member/register` → davet kodu ve şifre ile hesabı aktifleştirin (sonraki girişlerde `/member/login` üzerinden yalnızca telefon numarası ve şifre yeterlidir).
7. Üye ana ekranından profil fotoğrafını yükleyin (ilk yüklemeden sonra güvenlik kilidi devreye girer), ardından **QR okut ve giriş yap** ile QR'ı okutun.
8. Üye telefonunda canlı akan **Göster-Geç Kartı** açılırken, salon sahibinin **Banko Ekranı** sesli bildirimle birlikte anında yeşil yanar.
