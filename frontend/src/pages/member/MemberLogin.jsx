import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { memberApi, getRememberedGymId } from '../../api/client';
import { useMemberAuth } from '../../context/AuthContext';
import { getDeviceFingerprint } from '../../utils/device';
import TopBar from '../../components/TopBar.jsx';

export default function MemberLogin() {
  const navigate = useNavigate();
  const { login } = useMemberAuth();
  const rememberedGym = getRememberedGymId();

  const [form, setForm] = useState({
    phone_number: '',
    password: '',
    gym_id: '',
  });
  const [gymChoices, setGymChoices] = useState(null);
  const [showManualGymId, setShowManualGymId] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const payload = {
        phone_number: form.phone_number,
        password: form.password,
        device_fingerprint: getDeviceFingerprint(),
      };
      if (form.gym_id.trim()) {
        payload.gym_id = form.gym_id.trim();
      }

      const { data } = await memberApi.post('/auth/member/login', payload);

      if (data.requires_gym_selection && Array.isArray(data.gyms)) {
        setGymChoices(data.gyms);
        const preferred = data.gyms.find((g) => g.id === rememberedGym)?.id || data.gyms[0]?.id || '';
        setForm((prev) => ({ ...prev, gym_id: preferred }));
        return;
      }

      login({ accessToken: data.accessToken, refreshToken: data.refreshToken }, data.member);
      navigate('/member/home');
    } catch (err) {
      setError(err.response?.data?.error || 'Giriş başarısız.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app-shell">
      <TopBar title="Üye Girişi" />
      <div className="page page-narrow">
        <h1>Tekrar hoş geldin</h1>
        <p className="subtitle">Telefon numaran ve şifrenle hızlıca giriş yap.</p>

        {error && <div className="alert alert-danger">{error}</div>}

        <form onSubmit={handleSubmit} className="card">
          <div className="field">
            <label>Telefon numarası</label>
            <input
              required
              placeholder="05XX XXX XX XX"
              value={form.phone_number}
              onChange={(e) => {
                setGymChoices(null);
                setForm({ ...form, phone_number: e.target.value, gym_id: showManualGymId ? form.gym_id : '' });
              }}
            />
          </div>
          <div className="field">
            <label>Şifre</label>
            <input
              required
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </div>

          {gymChoices && (
            <div className="field">
              <label>Giriş yapılacak salonu seçin</label>
              <select
                required
                value={form.gym_id}
                onChange={(e) => setForm({ ...form, gym_id: e.target.value })}
              >
                {gymChoices.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
          )}

          {!gymChoices && showManualGymId && (
            <div className="field">
              <label>Salon ID (isteğe bağlı)</label>
              <input
                className="mono"
                placeholder={rememberedGym || 'Örn: xxxxxxxx-xxxx-...'}
                value={form.gym_id}
                onChange={(e) => setForm({ ...form, gym_id: e.target.value })}
              />
            </div>
          )}

          {!gymChoices && (
            <div style={{ marginBottom: 14 }}>
              <button
                type="button"
                className="link-muted"
                style={{ background: 'none', border: 'none', padding: 0, fontSize: '0.8rem' }}
                onClick={() => {
                  const next = !showManualGymId;
                  setShowManualGymId(next);
                  setForm((f) => ({ ...f, gym_id: next ? rememberedGym : '' }));
                }}
              >
                {showManualGymId ? 'Salon ID alanını gizle' : 'Farklı salon / Salon ID belirt (isteğe bağlı)'}
              </button>
            </div>
          )}

          <button className="btn btn-primary" disabled={loading}>
            {loading ? 'Giriş yapılıyor...' : (gymChoices ? 'Seçili salona giriş yap' : 'Giriş yap')}
          </button>
        </form>

        <p className="text-dim text-sm">
          Hesabın yok mu? <Link className="link-muted" to="/member/register">Davet koduyla kaydol</Link>
        </p>
      </div>
    </div>
  );
}
