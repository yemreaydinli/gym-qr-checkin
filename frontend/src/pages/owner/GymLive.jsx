import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, getStoredTokens, ownerApi } from '../../api/client';
import { playCheckinSound, unlockAudio } from '../../utils/sound';

const RESULT_LABELS = {
  success: 'GİRİŞ ONAYLANDI',
  failed_out_of_range: 'SALON DIŞINDA',
  failed_low_accuracy: 'DÜŞÜK GPS DOĞRULUĞU',
  failed_expired_membership: 'ÜYELİK SÜRESİ DOLMUŞ / DONDURULMUŞ',
  duplicate: 'MÜKERRER GİRİŞ DENEMESİ',
  failed_wrong_gym: 'YANLIŞ SALON QR KODU',
  failed_invalid_qr: 'GEÇERSİZ / PASİF QR',
  failed_suspended: 'ÜYELİK ASKIYA ALINMIŞ',
};

const SPOTLIGHT_DURATION_MS = 8000;

export default function GymLive({ gym }) {
  const [events, setEvents] = useState([]);
  const [connected, setConnected] = useState(false);
  const [spotlight, setSpotlight] = useState(null);
  const [kioskMode, setKioskMode] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());
  const [soundEnabled, setSoundEnabled] = useState(() => {
    return localStorage.getItem('qrgym_live_sound') !== '0';
  });

  const soundEnabledRef = useRef(soundEnabled);
  const spotlightTimerRef = useRef(null);
  const socketRef = useRef(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    localStorage.setItem('qrgym_live_sound', soundEnabled ? '1' : '0');
  }, [soundEnabled]);

  // Banko modunda canlı dijital saat
  useEffect(() => {
    if (!kioskMode) return undefined;
    const interval = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(interval);
  }, [kioskMode]);

  // Tam ekran (ESC ile çıkış) senkronizasyonu
  useEffect(() => {
    function onFullscreenChange() {
      if (!document.fullscreenElement && kioskMode) {
        // Kullanıcı ESC'ye bastığında dilerseniz overlay'den de çıkabilir
      }
    }
    function onKeyDown(e) {
      if (e.key === 'Escape' && kioskMode) {
        exitKioskMode();
      }
    }
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [kioskMode]);

  useEffect(() => {
    let active = true;

    ownerApi.get(`/checkins/gym/${gym.id}`, { params: { limit: 20 } })
      .then(({ data }) => {
        if (!active) return;
        const initial = (data.checkins || []).map((c) => ({
          checkin_id: c.id,
          result: c.result,
          timestamp: c.timestamp,
          distance_meters: c.distance_meters,
          package_type: c.package_type || null,
          days_remaining: c.days_remaining ?? null,
          device_count: c.device_count || 0,
          member: {
            id: c.member_id,
            full_name: c.full_name,
            photo_url: c.photo_url,
          },
        }));
        setEvents((prev) => {
          const existingIds = new Set(prev.map((e) => e.checkin_id));
          const merged = [...prev, ...initial.filter((i) => !existingIds.has(i.checkin_id))];
          return merged.slice(0, 50);
        });
      })
      .catch(() => {});

    const socket = io(API_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    function joinRoom() {
      const tokens = getStoredTokens('owner');
      if (tokens?.accessToken) {
        socket.emit('join-gym-room', { gymId: gym.id, token: tokens.accessToken });
      }
    }

    socket.on('connect', joinRoom);

    socket.on('joined-gym-room', () => {
      if (active) setConnected(true);
    });

    socket.on('join-gym-room-error', async (payload) => {
      if (payload?.reason === 'unauthorized') {
        try {
          await ownerApi.get(`/gyms/${gym.id}`);
          if (active && socket.connected) joinRoom();
        } catch {
          if (active) setConnected(false);
        }
      }
    });

    socket.on('checkin-result', (payload) => {
      if (!active) return;

      if (soundEnabledRef.current) {
        playCheckinSound(payload.result === 'success');
      }

      setSpotlight(payload);
      if (spotlightTimerRef.current) clearTimeout(spotlightTimerRef.current);
      spotlightTimerRef.current = setTimeout(() => {
        setSpotlight(null);
      }, SPOTLIGHT_DURATION_MS);

      setEvents((prev) => {
        const filtered = prev.filter((item) => item.checkin_id !== payload.checkin_id);
        return [payload, ...filtered].slice(0, 50);
      });
    });

    socket.on('disconnect', () => {
      if (active) setConnected(false);
    });

    return () => {
      active = false;
      if (spotlightTimerRef.current) clearTimeout(spotlightTimerRef.current);
      socket.disconnect();
    };
  }, [gym.id]);

  function toggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      unlockAudio();
      playCheckinSound(true);
    }
  }

  function enterKioskMode() {
    unlockAudio();
    setKioskMode(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
  }

  function exitKioskMode() {
    setKioskMode(false);
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  const spotlightSuccess = spotlight?.result === 'success';

  return (
    <div>
      {/* ---- TAM EKRAN BANKO / KİOSK MODU ---- */}
      {kioskMode && (
        <div
          className={`kiosk-overlay ${
            spotlight ? (spotlightSuccess ? 'flash-success' : 'flash-failed') : ''
          }`}
        >
          <div className="kiosk-topbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span className="brand-mark">Q</span>
              <strong style={{ fontSize: '1.2rem' }}>{gym.name} — Banko Ekranı</strong>
              <span className={`badge ${connected ? 'badge-success' : 'badge-muted'}`}>
                {connected ? '● Canlı' : '○ Bağlanıyor...'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="mono text-dim" style={{ fontSize: '1.1rem' }}>
                {nowClock.toLocaleTimeString('tr-TR')}
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={toggleSound}>
                {soundEnabled ? '🔊 Ses açık' : '🔇 Ses kapalı'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={exitKioskMode}>
                ✕ Banko modundan çık
              </button>
            </div>
          </div>

          <div className="kiosk-stage">
            {spotlight ? (
              <>
                <div className="kiosk-photo">
                  {spotlight.member?.photo_url
                    ? <img src={`${API_URL}${spotlight.member.photo_url}`} alt={spotlight.member.full_name} />
                    : (spotlight.member?.full_name || '?').slice(0, 2).toUpperCase()}
                </div>
                <div className={`kiosk-status-pill ${spotlightSuccess ? 'success' : 'failed'}`}>
                  {spotlightSuccess ? '✓ ' : '✕ '}
                  {RESULT_LABELS[spotlight.result] || spotlight.result}
                </div>
                <h1 className="kiosk-member-name">{spotlight.member?.full_name || 'Bilinmeyen Üye'}</h1>
                <div className="kiosk-meta mono">
                  {spotlight.package_type && `${spotlight.package_type} · `}
                  {spotlight.days_remaining != null && `Kalan süre: ${spotlight.days_remaining} gün · `}
                  {new Date(spotlight.timestamp).toLocaleTimeString('tr-TR')}
                  {spotlight.distance_meters != null && ` · ~${Math.round(spotlight.distance_meters)}m`}
                </div>
                {spotlight.device_count > 1 && (
                  <div style={{ marginTop: 14 }}>
                    <span className="badge badge-warning" style={{ fontSize: '1rem', padding: '6px 16px' }}>
                      ⚠ Çoklu cihaz kullanımı tespit edildi ({spotlight.device_count} farklı cihaz)
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div style={{ opacity: 0.75 }}>
                <div style={{ fontSize: '3.5rem', marginBottom: 12 }}>📲</div>
                <h2 style={{ fontSize: '1.8rem', marginBottom: 8 }}>Kapı Girişi Bekleniyor...</h2>
                <p className="text-dim" style={{ fontSize: '1.05rem', maxWidth: 460 }}>
                  Üye QR kodu okuttuğu anda ekran tam boy yeşil/kırmızı aydınlanır ve sesli bildirim çalar.
                </p>
              </div>
            )}
          </div>

          {events.length > 0 && (
            <div className="kiosk-recent-strip">
              {events.slice(0, 4).map((ev) => {
                const ok = ev.result === 'success';
                return (
                  <div key={ev.checkin_id} className={`live-card ${ok ? 'success' : 'failed'}`} style={{ padding: 10 }}>
                    <div className="avatar" style={{ width: 38, height: 38 }}>
                      {ev.member?.photo_url
                        ? <img src={`${API_URL}${ev.member.photo_url}`} alt={ev.member.full_name} />
                        : (ev.member?.full_name || '?').slice(0, 2).toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="text-sm" style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ev.member?.full_name || 'Bilinmeyen'}
                      </div>
                      <div className="text-dim mono" style={{ fontSize: '0.75rem' }}>
                        {new Date(ev.timestamp).toLocaleTimeString('tr-TR')}
                      </div>
                    </div>
                    <span className={`badge ${ok ? 'badge-success' : 'badge-danger'}`}>
                      {ok ? 'OK' : 'RED'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---- NORMAL PANEL GÖRÜNÜMÜ ---- */}
      <div className="card-title-row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0 }}>Anlık giriş akışı</h2>
          <span className={`badge ${connected ? 'badge-success' : 'badge-muted'}`}>
            {connected ? '● Canlı' : '○ Bağlanıyor...'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={toggleSound}>
            {soundEnabled ? '🔊 Sesli uyarı açık' : '🔇 Sesli uyarı kapalı'}
          </button>
          <button type="button" className="btn btn-primary btn-sm" style={{ width: 'auto' }} onClick={enterKioskMode}>
            🖥️ Tam Ekran Banko Modu
          </button>
        </div>
      </div>

      {/* Son anlık okutma vurgu kartı */}
      {spotlight && (
        <div className={`spotlight-card ${spotlightSuccess ? 'success' : 'failed'}`}>
          <div className="spotlight-photo">
            {spotlight.member?.photo_url
              ? <img src={`${API_URL}${spotlight.member.photo_url}`} alt={spotlight.member.full_name} />
              : (spotlight.member?.full_name || '?').slice(0, 2).toUpperCase()}
          </div>
          <div style={{ flex: 1 }}>
            <span className={`badge ${spotlightSuccess ? 'badge-success' : 'badge-danger'}`} style={{ marginBottom: 8 }}>
              {RESULT_LABELS[spotlight.result] || spotlight.result}
            </span>
            <h2 style={{ fontSize: '1.5rem', margin: '0 0 4px' }}>
              {spotlight.member?.full_name || 'Bilinmeyen üye'}
            </h2>
            <div className="text-dim mono text-sm">
              {spotlight.package_type && `${spotlight.package_type} · `}
              {spotlight.days_remaining != null && `Kalan: ${spotlight.days_remaining} gün · `}
              {new Date(spotlight.timestamp).toLocaleTimeString('tr-TR')}
              {spotlight.distance_meters != null && ` · ~${Math.round(spotlight.distance_meters)}m`}
            </div>
            {spotlight.device_count > 1 && (
              <div style={{ marginTop: 8 }}>
                <span className="badge badge-warning">⚠ {spotlight.device_count} farklı cihaz sinyali</span>
              </div>
            )}
          </div>
        </div>
      )}

      {events.length === 0 ? (
        <div className="card empty-state">
          <p>Henüz bir giriş denemesi yok. Bir üye QR kodu okuttuğunda sesli uyarıyla birlikte burada anında görünecek.</p>
        </div>
      ) : (
        <div className="live-feed">
          {events.map((ev) => {
            const isSuccess = ev.result === 'success';
            return (
              <div key={ev.checkin_id} className={`live-card ${isSuccess ? 'success' : 'failed'}`}>
                <div className="live-avatar">
                  {ev.member?.photo_url
                    ? <img src={`${API_URL}${ev.member.photo_url}`} alt={ev.member.full_name} />
                    : (ev.member?.full_name || '?').slice(0, 2).toUpperCase()}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>{ev.member?.full_name || 'Bilinmeyen üye'}</span>
                    {ev.device_count > 1 && (
                      <span className="badge badge-warning" title="Bu üyelik birden fazla cihazda kullanılmış">
                        ⚠ {ev.device_count} cihaz
                      </span>
                    )}
                  </div>
                  <div className="text-dim text-sm mono">
                    {new Date(ev.timestamp).toLocaleTimeString('tr-TR')}
                    {ev.distance_meters != null && ` · ${Math.round(ev.distance_meters)}m`}
                    {ev.days_remaining != null && ` · Kalan: ${ev.days_remaining} gün`}
                  </div>
                </div>
                <span className={`badge ${isSuccess ? 'badge-success' : 'badge-danger'}`}>
                  {RESULT_LABELS[ev.result] || ev.result}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
