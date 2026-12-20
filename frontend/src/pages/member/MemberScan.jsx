import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { memberApi } from '../../api/client';
import { getDeviceFingerprint } from '../../utils/device';
import TopBar from '../../components/TopBar.jsx';

// Akış: 'scanning' -> 'locating' -> 'submitting' -> 'success' | 'failed'
export default function MemberScan() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState('scanning');
  const [message, setMessage] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [detail, setDetail] = useState(null);
  const fileInputRef = useRef(null);
  const handledRef = useRef(false);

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
      qrToken = decodedText?.trim(); // düz metin QR da destekle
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
      setPhase('success');
      setDetail({ distance: data.distance_meters });
      setMessage('Giriş başarılı!');
    } catch (err) {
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
          <div className="scan-status">
            <div className="icon-circle success">✓</div>
            <h2>{message}</h2>
            {detail?.distance != null && <p className="text-dim mono">Salona uzaklık: ~{detail.distance}m</p>}
            <button className="btn btn-primary" style={{ marginTop: 20 }} onClick={() => navigate('/member/home')}>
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
