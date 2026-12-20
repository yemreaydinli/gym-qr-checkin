import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, getStoredTokens, ownerApi } from '../../api/client';

const RESULT_LABELS = {
  success: 'Giriş başarılı',
  failed_out_of_range: 'Salon dışında',
  failed_low_accuracy: 'Konum doğruluğu düşük',
  failed_expired_membership: 'Üyelik pasif / dolmuş',
  duplicate: 'Mükerrer giriş denemesi',
  failed_wrong_gym: 'Yanlış salon QR\'ı',
  failed_invalid_qr: 'Geçersiz / pasif QR',
  failed_suspended: 'Üyelik askıya alınmış',
};

export default function GymLive({ gym }) {
  const [events, setEvents] = useState([]);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef(null);

  useEffect(() => {
    let active = true;

    // Sayfa açıldığında veya yenilendiğinde son giriş denemelerini getir
    ownerApi.get(`/checkins/gym/${gym.id}`, { params: { limit: 20 } })
      .then(({ data }) => {
        if (!active) return;
        const initial = (data.checkins || []).map((c) => ({
          checkin_id: c.id,
          result: c.result,
          timestamp: c.timestamp,
          distance_meters: c.distance_meters,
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
          // Access token süresi dolmuşsa interceptor ile yenileyip odaya tekrar katıl
          await ownerApi.get(`/gyms/${gym.id}`);
          if (active && socket.connected) joinRoom();
        } catch {
          if (active) setConnected(false);
        }
      }
    });

    socket.on('checkin-result', (payload) => {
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
      socket.disconnect();
    };
  }, [gym.id]);

  return (
    <div>
      <div className="card-title-row">
        <h2>Anlık giriş akışı</h2>
        <span className={`badge ${connected ? 'badge-success' : 'badge-muted'}`}>
          {connected ? '● Canlı bağlantı aktif' : '○ Bağlanıyor...'}
        </span>
      </div>

      {events.length === 0 ? (
        <div className="card empty-state">
          <p>Henüz bir giriş denemesi yok. Bir üye QR kodu okuttuğunda burada anında görünecek.</p>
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
