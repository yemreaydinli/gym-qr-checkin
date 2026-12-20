import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { memberApi, API_URL } from '../../api/client';
import { useMemberAuth } from '../../context/AuthContext';
import { formatDateTR } from '../../utils/device';
import TopBar from '../../components/TopBar.jsx';

const STATUS_LABELS = {
  active: { label: 'Aktif', cls: 'badge-success' },
  expired: { label: 'Süresi dolmuş', cls: 'badge-danger' },
  frozen: { label: 'Dondurulmuş', cls: 'badge-warning' },
  upcoming: { label: 'Henüz başlamadı', cls: 'badge-warning' },
};

const CHECKIN_LABELS = {
  success: { label: 'Başarılı', cls: 'badge-success' },
  duplicate: { label: 'Mükerrer', cls: 'badge-warning' },
  failed_out_of_range: { label: 'Salon dışı', cls: 'badge-danger' },
  failed_low_accuracy: { label: 'Düşük GPS', cls: 'badge-danger' },
  failed_expired_membership: { label: 'Üyelik pasif', cls: 'badge-danger' },
  failed_suspended: { label: 'Askıda', cls: 'badge-danger' },
  failed_wrong_gym: { label: 'Yanlış salon', cls: 'badge-danger' },
  failed_invalid_qr: { label: 'Geçersiz QR', cls: 'badge-danger' },
};

export default function MemberHome() {
  const { logout } = useMemberAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [membership, setMembership] = useState(null);
  const [recentCheckins, setRecentCheckins] = useState([]);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  function load() {
    memberApi.get('/members/me')
      .then(({ data }) => {
        setProfile(data.member);
        setMembership(data.membership);
      })
      .catch((err) => setError(err.response?.data?.error || 'Profil yüklenemedi.'));

    memberApi.get('/checkins/me')
      .then(({ data }) => setRecentCheckins(data.checkins || []))
      .catch(() => {});
  }

  useEffect(() => { load(); }, []);

  async function handlePhotoChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploading(true);
    const formData = new FormData();
    formData.append('photo', file);
    try {
      await memberApi.post('/members/me/photo', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Fotoğraf yüklenemedi.');
    } finally {
      setUploading(false);
      if (e.target) e.target.value = '';
    }
  }

  function handleLogout() {
    logout();
    navigate('/');
  }

  const st = membership ? (STATUS_LABELS[membership.computed_status] || STATUS_LABELS.expired) : null;
  const isPhotoLocked = Boolean(profile?.photo_url);

  return (
    <div className="app-shell">
      <TopBar title={profile?.gym_name || 'Üyelik'} brandTo="/member/home" onLogout={handleLogout} />
      <div className="page page-narrow">
        {error && <div className="alert alert-danger">{error}</div>}
        {profile?.status === 'suspended' && (
          <div className="alert alert-danger">
            Üyeliğiniz salon yönetimi tarafından askıya alınmış.
          </div>
        )}

        {profile && (
          <div className="card" style={{ textAlign: 'center' }}>
            <div
              className="avatar"
              style={{
                width: 92,
                height: 92,
                margin: '0 auto 12px',
                fontSize: '1.4rem',
                cursor: isPhotoLocked ? 'default' : 'pointer',
              }}
              onClick={() => {
                if (!isPhotoLocked) fileRef.current?.click();
              }}
            >
              {profile.photo_url
                ? <img src={`${API_URL}${profile.photo_url}`} alt={profile.full_name} />
                : profile.full_name.slice(0, 2).toUpperCase()}
            </div>

            {!isPhotoLocked ? (
              <div style={{ marginBottom: 14 }}>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handlePhotoChange} />
                <button
                  className="link-muted"
                  style={{ background: 'none', border: 'none' }}
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                >
                  {uploading ? 'Yükleniyor...' : '📷 Profil fotoğrafı ekle'}
                </button>
                <div className="text-dim" style={{ fontSize: '0.75rem', marginTop: 4 }}>
                  Güvenlik için ilk yüklemeden sonra fotoğraf kilitlenir.
                </div>
              </div>
            ) : (
              <div className="text-dim" style={{ fontSize: '0.78rem', marginBottom: 14 }}>
                🔒 Fotoğraf kilitli · Değişiklik için salon yönetimine başvurun
              </div>
            )}

            <h1 style={{ marginBottom: 4 }}>{profile.full_name}</h1>
            <p className="text-dim mono" style={{ marginBottom: 16 }}>{profile.phone_number}</p>

            {membership && st && (
              <div style={{ marginBottom: 20 }}>
                <span className={`badge ${st.cls}`}>
                  {st.label}
                  {membership.computed_status === 'active' && membership.days_remaining != null && ` · ${membership.days_remaining} gün kaldı`}
                </span>
                <p className="text-dim text-sm mono" style={{ marginTop: 8 }}>
                  {membership.package_type} · {formatDateTR(membership.start_date)} → {formatDateTR(membership.end_date)}
                </p>
              </div>
            )}

            <button
              className="btn btn-primary"
              disabled={profile.status === 'suspended'}
              onClick={() => navigate('/member/scan')}
            >
              📷 QR okut ve giriş yap
            </button>
          </div>
        )}

        {recentCheckins.length > 0 && (
          <div className="card">
            <h2 style={{ marginBottom: 12 }}>Son girişlerim</h2>
            {recentCheckins.slice(0, 5).map((c) => {
              const badge = CHECKIN_LABELS[c.result] || { label: c.result, cls: 'badge-muted' };
              return (
                <div key={c.id} className="list-row">
                  <div style={{ flex: 1 }}>
                    <div className="text-sm" style={{ fontWeight: 600 }}>
                      {new Date(c.timestamp).toLocaleString('tr-TR')}
                    </div>
                    {c.distance_meters != null && (
                      <div className="text-dim text-sm mono">Mesafe: ~{Math.round(c.distance_meters)}m</div>
                    )}
                  </div>
                  <span className={`badge ${badge.cls}`}>{badge.label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
