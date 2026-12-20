import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { memberApi, API_URL } from '../../api/client';
import { getDeviceFingerprint } from '../../utils/device';
import { playCheckinSound, unlockAudio } from '../../utils/sound';
import TopBar from '../../components/TopBar.jsx';

const PASS_VALID_SECONDS = 60;

// Akış: 'scanning' -> 'locating' -> 'submitting' -> 'success' | 'failed'
export default function MemberScan() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState('scanning');
  const [message, setMessage] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [detail, setDetail] = useState(null);
  const [liveNow, setLiveNow] = useState(() => Date.now());
  const fileInputRef = useRef(null);
  const handledRef = useRef(false);

  // Başarılı girişte "Göster-Geç" ekranında canlı akan saat ve geri sayım (ekran görüntüsü taklidini önler)
  useEffect(() => {
    if (phase !== 'success') return undefined;
    const timer = setInterval(() => setLiveNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'scanning') return undefined;

    let cancelled = false;
    handledRef.current = false;
    setCameraError('');

    const scanner = new Html5Qrcode('qr-reader');

    const startPromise = scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 240, height: 240 } },
      async (decodedText) => {
        if (cancelled || handledRef.current) return;
        handledRef.current = true;
        try {
          if (scanner.isScanning) {
            await scanner.stop();
            scanner.clear();
          }
        } catch {
          // zaten durmuş olabilir
        }
        handleDecoded(decodedText);
      },
      () => {}
    );

    startPromise.catch(() => {
      if (!cancelled) {
        setCameraError('Kamera başlatılamadı. Kamera izni verin veya aşağıdan QR görseli seçerek okutun.');
      }
    });

    return () => {
      cancelled = true;
      startPromise
        .then(async () => {
          try {
            if (scanner.isScanning) {
              await scanner.stop();
            }
            scanner.clear();
          } catch {
            // yoksay
          }
        })
        .catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  async function handleFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    unlockAudio();

    try {
      const tempId = 'qr-file-reader-temp';
      let el = document.getElementById(tempId);
      if (!el) {
        el = document.createElement('div');
        el.id = tempId;
        el.style.display = 'none';
        document.body.appendChild(el);
      }
      const fileScanner = new Html5Qrcode(tempId);
      const decodedText = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      handledRef.current = true;
      handleDecoded(decodedText);
    } catch {
      setPhase('failed');
      setMessage('Seçilen görselde geçerli bir QR kod bulunamadı.');
    } finally {
      if (e.target) e.target.value = '';
    }
  }

  function handleDecoded(decodedText) {
    let qrToken;
    try {
      const parsed = JSON.parse(decodedText);
      qrToken = parsed?.t;
    } catch {
      qrToken = decodedText?.trim();
    }
    if (!qrToken) {
      setPhase('failed');
      setMessage('QR kod içeriği geçersiz veya okunamadı.');
      return;
    }

    setPhase('locating');

    if (!navigator.geolocation) {
      setPhase('failed');
      setMessage('Cihazınız konum servisini desteklemiyor.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => submitCheckin(qrToken, pos.coords),
      () => {
        setPhase('failed');
        setMessage('Konum izni verilmedi veya konum alınamadı. Giriş yapabilmek için konum izni gereklidir.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  async function submitCheckin(qr_token, coords) {
    setPhase('submitting');
    try {
      const { data } = await memberApi.post('/checkins', {
        qr_token,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        device_fingerprint: getDeviceFingerprint(),
      });
      playCheckinSound(true);
      setLiveNow(Date.now());
      setDetail({
        approvedAt: Date.now(),
        checkinId: data.checkin?.id || '',
        distance: data.distance_meters,
        gymName: data.gym_name,
        member: data.member,
        packageType: data.membership?.package_type,
        daysRemaining: data.days_remaining,
      });
      setMessage('GİRİŞ ONAYLANDI');
      setPhase('success');
    } catch (err) {
      playCheckinSound(false);
      setPhase('failed');
      setMessage(err.response?.data?.error || 'Giriş yapılamadı.');
    }
  }

  function retry() {
    setMessage('');
    setCameraError('');
    setDetail(null);
    setPhase('scanning');
  }

  const elapsedSec = detail?.approvedAt ? Math.floor((liveNow - detail.approvedAt) / 1000) : 0;
  const remainingPassSec = Math.max(0, PASS_VALID_SECONDS - elapsedSec);
  const progressPct = (remainingPassSec / PASS_VALID_SECONDS) * 100;
  const nowDate = new Date(liveNow);
  const liveClockStr = `${nowDate.toLocaleTimeString('tr-TR')}.${String(Math.floor(nowDate.getMilliseconds() / 100))}`;

  return (
    <div className="app-shell">
      <TopBar
        title="QR Okut"
        brandTo="/member/home"
        right={<Link to="/member/home" className="btn btn-ghost btn-sm">← Ana ekran</Link>}
      />
      <div className="page page-narrow">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleFileSelect}
        />

        {phase === 'scanning' && (
          <>
            <h1>QR kodu okut</h1>
            <p className="subtitle">Salon girişindeki sabit QR kodu kameraya göster.</p>
            {cameraError && <div className="alert alert-danger">{cameraError}</div>}
            <div id="qr-reader" style={{ width: '100%', minHeight: cameraError ? 0 : 260 }} />
            <button
              type="button"
              className="btn btn-secondary btn-block"
              style={{ marginTop: 14 }}
              onClick={() => fileInputRef.current?.click()}
            >
              🖼️ Görselden QR okut
            </button>
          </>
        )}

        {phase === 'locating' && (
          <div className="scan-status">
            <div className="icon-circle loading">📍</div>
            <h2>Konum alınıyor...</h2>
            <p className="text-dim">Doğru sonuç için açık bir alanda olduğundan emin olun.</p>
          </div>
        )}

        {phase === 'submitting' && (
          <div className="scan-status">
            <div className="icon-circle loading">⏳</div>
            <h2>Doğrulanıyor...</h2>
          </div>
        )}

        {phase === 'success' && (
          <div>
            <div className="live-pass-card">
              <div className="live-pass-shimmer" />

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <span className="live-pulse-dot" />
                <span className="badge badge-success" style={{ fontSize: '0.82rem' }}>
                  CANLI GÖSTER-GEÇ KARTI
                </span>
              </div>

              <div
                className="avatar"
                style={{
                  width: 96,
                  height: 96,
                  margin: '0 auto 12px',
                  fontSize: '1.6rem',
                  border: '3px solid var(--success)',
                }}
              >
                {detail?.member?.photo_url
                  ? <img src={`${API_URL}${detail.member.photo_url}`} alt={detail.member.full_name} />
                  : (detail?.member?.full_name || '✓').slice(0, 2).toUpperCase()}
              </div>

              <h1 style={{ color: 'var(--success)', marginBottom: 4 }}>{message}</h1>
              {detail?.member?.full_name && (
                <h2 style={{ marginBottom: 4 }}>{detail.member.full_name}</h2>
              )}
              {detail?.gymName && (
                <div className="text-dim text-sm">{detail.gymName}</div>
              )}

              <div className="live-pass-clock">{liveClockStr}</div>

              <div className="text-sm mono" style={{ color: 'var(--text)', marginBottom: 6 }}>
                {detail?.packageType && `${detail.packageType}`}
                {detail?.daysRemaining != null && ` · Kalan: ${detail.daysRemaining} gün`}
                {detail?.distance != null && ` · ~${detail.distance}m`}
              </div>

              {detail?.checkinId && (
                <div className="text-dim mono" style={{ fontSize: '0.75rem' }}>
                  Doğrulama Kodu: #{detail.checkinId.slice(0, 8).toUpperCase()}
                </div>
              )}

              <div className="live-pass-bar-track">
                <div className="live-pass-bar-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <div className="text-dim" style={{ fontSize: '0.75rem', marginTop: 6 }}>
                {remainingPassSec > 0
                  ? `Kapı geçiş ekranı aktif (${remainingPassSec} sn)`
                  : 'Geçiş kartı süresi doldu (giriş kaydınız tamamlandı)'}
              </div>
            </div>

            <button className="btn btn-primary" style={{ marginTop: 18 }} onClick={() => navigate('/member/home')}>
              Ana ekrana dön
            </button>
          </div>
        )}

        {phase === 'failed' && (
          <div className="scan-status">
            <div className="icon-circle failed">✕</div>
            <h2>Giriş yapılamadı</h2>
            <p className="text-dim">{message}</p>
            <button className="btn btn-primary" style={{ marginTop: 20 }} onClick={retry}>
              Tekrar dene
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              style={{ marginTop: 10 }}
              onClick={() => fileInputRef.current?.click()}
            >
              🖼️ Görselden QR okut
            </button>
            <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => navigate('/member/home')}>
              Ana ekrana dön
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
