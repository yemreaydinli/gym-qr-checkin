import { useState } from 'react';
import { ownerApi } from '../../api/client';

function addDaysISO(baseDateStr, days) {
  const base = baseDateStr ? new Date(`${baseDateStr}T00:00:00`) : new Date();
  base.setDate(base.getDate() + days);
  return base.toISOString().slice(0, 10);
}

const PACKAGE_PRESETS = [
  { label: 'Aylık', days: 30 },
  { label: '3 Aylık', days: 90 },
  { label: '6 Aylık', days: 180 },
  { label: 'Yıllık', days: 365 },
];

export default function GymInvite({ gym }) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    full_name: '',
    phone_number: '',
    package_type: 'Aylık',
    start_date: today,
    end_date: addDaysISO(today, 30),
  });
  const [result, setResult] = useState(null);
  const [copiedMsg, setCopiedMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  function applyPreset(preset) {
    const start = form.start_date || today;
    setForm({
      ...form,
      package_type: preset.label,
      start_date: start,
      end_date: addDaysISO(start, preset.days),
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setResult(null);
    setCopiedMsg('');
    setLoading(true);
    try {
      const { data } = await ownerApi.post(`/members/gym/${gym.id}/invite`, form);
      setResult(data);
      setForm({
        full_name: '',
        phone_number: '',
        package_type: 'Aylık',
        start_date: today,
        end_date: addDaysISO(today, 30),
      });
    } catch (err) {
      setError(err.response?.data?.error || 'Üye oluşturulamadı.');
    } finally {
      setLoading(false);
    }
  }

  function copyText(text, label) {
    navigator.clipboard?.writeText(text);
    setCopiedMsg(label);
    setTimeout(() => setCopiedMsg(''), 2500);
  }

  return (
    <div>
      <h2>Yeni üye davet et</h2>
      <p className="subtitle">Üye bilgilerini gir, üyenin hesabını kurması için tek kullanımlık bir davet kodu üretilir.</p>

      {error && <div className="alert alert-danger">{error}</div>}
      {result && (
        <div className="alert alert-success">
          <div>
            <strong>{result.member.full_name}</strong> davet edildi. Davet kodu:{' '}
            <span className="mono" style={{ fontSize: '1.15rem', fontWeight: 800 }}>{result.invite_code}</span>
          </div>
          <div className="text-sm" style={{ marginTop: 4 }}>
            Bu kodu üyeyle paylaş — {new Date(result.invite_expires_at).toLocaleString('tr-TR')} tarihine kadar geçerli.
          </div>
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => copyText(result.invite_code, 'Davet kodu kopyalandı!')}
            >
              📋 Kodu kopyala
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                copyText(`${window.location.origin}/member/register?code=${result.invite_code}`, 'Kayıt bağlantısı kopyalandı!')
              }
            >
              🔗 Kayıt linkini kopyala
            </button>
            {copiedMsg && <span className="text-sm" style={{ alignSelf: 'center' }}>{copiedMsg}</span>}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="card">
        <div className="field">
          <label>Ad Soyad</label>
          <input required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </div>
        <div className="field">
          <label>Telefon numarası</label>
          <input
            required
            placeholder="05XX XXX XX XX"
            value={form.phone_number}
            onChange={(e) => setForm({ ...form, phone_number: e.target.value })}
          />
        </div>
        <div className="field">
          <label>Paket türü</label>
          <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
            {PACKAGE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`btn btn-sm ${form.package_type === p.label ? 'btn-secondary' : 'btn-ghost'}`}
                onClick={() => applyPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <input required value={form.package_type} onChange={(e) => setForm({ ...form, package_type: e.target.value })} />
        </div>
        <div className="field-row">
          <div className="field">
            <label>Başlangıç tarihi</label>
            <input required type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
          </div>
          <div className="field">
            <label>Bitiş tarihi</label>
            <input required type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
          </div>
        </div>
        <button className="btn btn-primary" disabled={loading}>{loading ? 'Oluşturuluyor...' : 'Davet kodu oluştur'}</button>
      </form>
    </div>
  );
}
