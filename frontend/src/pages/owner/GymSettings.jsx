import { useEffect, useState } from 'react';
import { ownerApi } from '../../api/client';

export default function GymSettings({ gym, onUpdated }) {
  const [form, setForm] = useState({
    name: gym.name || '',
    latitude: gym.latitude ?? '',
    longitude: gym.longitude ?? '',
    allowed_radius_meters: gym.allowed_radius_meters ?? 100,
    duplicate_check_minutes: gym.duplicate_check_minutes ?? 5,
    is_active: gym.is_active ?? true,
  });
  const [qrPreviewUrl, setQrPreviewUrl] = useState('');
  const [regenerating, setRegenerating] = useState(false);
  const [locLoading, setLocLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setForm({
      name: gym.name || '',
      latitude: gym.latitude ?? '',
      longitude: gym.longitude ?? '',
      allowed_radius_meters: gym.allowed_radius_meters ?? 100,
      duplicate_check_minutes: gym.duplicate_check_minutes ?? 5,
      is_active: gym.is_active ?? true,
    });
  }, [gym]);

  useEffect(() => {
    let objectUrl = '';
    let active = true;

    ownerApi.get(`/gyms/${gym.id}/qr?inline=1`, { responseType: 'blob' })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setQrPreviewUrl(objectUrl);
      })
      .catch(() => {});

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [gym.id, gym.qr_token]);

  function useMyLocation() {
    if (!navigator.geolocation) {
      setError('Tarayıcınız konum servislerini desteklemiyor.');
      return;
    }
    setLocLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({
          ...f,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        }));
        setLocLoading(false);
      },
      () => {
        setError('Konum alınamadı. Lütfen izin verin veya elle girin.');
        setLocLoading(false);
      }
    );
  }

  async function handleSave(e) {
    e.preventDefault();
    setError('');
    setSavedMsg('');
    setSaving(true);
    try {
      const { data } = await ownerApi.patch(`/gyms/${gym.id}`, {
        name: form.name,
        latitude: Number(form.latitude),
        longitude: Number(form.longitude),
        allowed_radius_meters: Number(form.allowed_radius_meters),
        duplicate_check_minutes: Number(form.duplicate_check_minutes),
        is_active: Boolean(form.is_active),
      });
      onUpdated(data.gym);
      setSavedMsg('Ayarlar kaydedildi.');
    } catch (err) {
      setError(err.response?.data?.error || 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  }

  async function downloadQr() {
    setError('');
    try {
      const { data } = await ownerApi.get(`/gyms/${gym.id}/qr`, { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(gym.name || 'salon').replace(/\s+/g, '-')}-qr.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('QR kodu indirilemedi.');
    }
  }

  async function regenerateQr() {
    if (!window.confirm('Yeni QR kod üretildiğinde daha önce yazdırdığınız eski QR kod geçersiz olacaktır. Devam edilsin mi?')) {
      return;
    }
    setError('');
    setSavedMsg('');
    setRegenerating(true);
    try {
      const { data } = await ownerApi.post(`/gyms/${gym.id}/regenerate-qr`);
      onUpdated(data.gym);
      setSavedMsg('Yeni QR kodu oluşturuldu. Eski QR kod artık geçersiz.');
    } catch (err) {
      setError(err.response?.data?.error || 'QR kodu yenilenemedi.');
    } finally {
      setRegenerating(false);
    }
  }

  return (
    <div>
      <h2>Salon Ayarları</h2>

      <div className="card">
        <div className="card-title-row"><h3 style={{ margin: 0 }}>Sabit giriş QR kodu</h3></div>
        <p className="text-dim text-sm">
          Bu QR&apos;ı yazdırıp salon girişine asın. İçeriği tahmin edilemez bir token&apos;dır, salon ID&apos;si değil.
        </p>

        {qrPreviewUrl && (
          <div style={{ margin: '14px 0', display: 'inline-block', padding: 10, background: '#fff', borderRadius: 10 }}>
            <img src={qrPreviewUrl} alt="Salon QR Kodu" style={{ width: 196, height: 196, display: 'block' }} />
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={downloadQr}>
            ⬇ QR kodunu indir (PNG)
          </button>
          <button type="button" className="btn btn-ghost" onClick={regenerateQr} disabled={regenerating}>
            {regenerating ? 'Yenileniyor...' : '↻ QR kodunu yenile'}
          </button>
        </div>

        <div className="text-dim text-sm" style={{ marginTop: 14 }}>
          Salon ID: <span className="mono">{gym.id}</span>
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {savedMsg && <div className="alert alert-success">{savedMsg}</div>}

      <form onSubmit={handleSave} className="card">
        <div className="field">
          <label>Salon adı</label>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>

        <div className="field-row">
          <div className="field">
            <label>Enlem (latitude)</label>
            <input
              required
              type="number"
              step="any"
              value={form.latitude}
              onChange={(e) => setForm({ ...form, latitude: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Boylam (longitude)</label>
            <input
              required
              type="number"
              step="any"
              value={form.longitude}
              onChange={(e) => setForm({ ...form, longitude: e.target.value })}
            />
          </div>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-block"
          style={{ marginBottom: 14 }}
          onClick={useMyLocation}
          disabled={locLoading}
        >
          {locLoading ? 'Konum alınıyor...' : '📍 Mevcut konumumu kullan'}
        </button>

        <div className="field-row">
          <div className="field">
            <label>GPS yarıçapı (metre)</label>
            <input
              required
              type="number"
              min={5}
              max={5000}
              value={form.allowed_radius_meters}
              onChange={(e) => setForm({ ...form, allowed_radius_meters: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Mükerrer bekleme (dk)</label>
            <input
              required
              type="number"
              min={0}
              max={1440}
              value={form.duplicate_check_minutes}
              onChange={(e) => setForm({ ...form, duplicate_check_minutes: e.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label>Durum</label>
          <select
            value={form.is_active ? '1' : '0'}
            onChange={(e) => setForm({ ...form, is_active: e.target.value === '1' })}
          >
            <option value="1">Aktif</option>
            <option value="0">Pasif (girişler reddedilir)</option>
          </select>
        </div>

        <button className="btn btn-primary" disabled={saving}>
          {saving ? 'Kaydediliyor...' : 'Kaydet'}
        </button>
      </form>
    </div>
  );
}
