import { useEffect, useRef, useState } from 'react';
import { ownerApi, API_URL } from '../../api/client';
import { formatDateTR } from '../../utils/device';

const STATUS_LABELS = {
  active: { label: 'Aktif', cls: 'badge-success' },
  expired: { label: 'Süresi dolmuş', cls: 'badge-danger' },
  frozen: { label: 'Dondurulmuş', cls: 'badge-warning' },
  upcoming: { label: 'Henüz başlamadı', cls: 'badge-warning' },
  unknown: { label: 'Paket yok', cls: 'badge-muted' },
};

export default function GymMembers({ gym }) {
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editingMemberId, setEditingMemberId] = useState(null);
  const [editForm, setEditForm] = useState({ package_type: '', start_date: '', end_date: '' });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const photoFileRef = useRef(null);
  const photoTargetMemberRef = useRef(null);

  function load() {
    setLoading(true);
    ownerApi.get(`/members/gym/${gym.id}`)
      .then(({ data }) => setMembers(data.members))
      .catch((err) => setError(err.response?.data?.error || 'Üyeler yüklenemedi.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => { load(); }, [gym.id]);

  function triggerOwnerPhotoUpload(member) {
    photoTargetMemberRef.current = member;
    photoFileRef.current?.click();
  }

  async function handleOwnerPhotoSelected(e) {
    const file = e.target.files?.[0];
    const targetMember = photoTargetMemberRef.current;
    if (!file || !targetMember) return;

    setError('');
    setNotice('');
    const formData = new FormData();
    formData.append('photo', file);
    try {
      await ownerApi.post(`/members/gym/${gym.id}/member/${targetMember.id}/photo`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setNotice(`${targetMember.full_name} için profil fotoğrafı güncellendi.`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Fotoğraf yüklenemedi.');
    } finally {
      if (e.target) e.target.value = '';
      photoTargetMemberRef.current = null;
    }
  }

  async function unlockMemberPhoto(member) {
    if (!window.confirm(`${member.full_name} adlı üyenin mevcut fotoğrafını silip tekrar fotoğraf yükleme izni vermek istiyor musunuz?`)) {
      return;
    }
    setError('');
    setNotice('');
    try {
      await ownerApi.delete(`/members/gym/${gym.id}/member/${member.id}/photo`);
      setNotice(`${member.full_name} fotoğraf kilidi açıldı; üye kendi uygulamasından yeni fotoğraf yükleyebilir.`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Fotoğraf kilidi sıfırlanamadı.');
    }
  }

  async function toggleStatus(member) {
    setError('');
    setNotice('');
    const newStatus = member.status === 'suspended' ? 'active' : 'suspended';
    try {
      await ownerApi.patch(`/members/gym/${gym.id}/member/${member.id}/status`, { status: newStatus });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Durum güncellenemedi.');
    }
  }

  async function toggleFreeze(member) {
    setError('');
    setNotice('');
    try {
      await ownerApi.patch(`/members/gym/${gym.id}/member/${member.id}/membership`, {
        frozen: !member.frozen,
      });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Dondurma durumu güncellenemedi.');
    }
  }

  function startEditPackage(member) {
    setError('');
    setNotice('');
    const today = new Date().toISOString().slice(0, 10);
    setEditingMemberId(member.id);
    setEditForm({
      package_type: member.package_type || 'Aylık',
      start_date: member.start_date ? String(member.start_date).slice(0, 10) : today,
      end_date: member.end_date ? String(member.end_date).slice(0, 10) : today,
    });
  }

  async function savePackage(e, memberId) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await ownerApi.patch(`/members/gym/${gym.id}/member/${memberId}/membership`, editForm);
      setEditingMemberId(null);
      setNotice('Üyelik paketi güncellendi.');
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Paket güncellenemedi.');
    }
  }

  async function regenerateInvite(member) {
    setError('');
    setNotice('');
    try {
      const { data } = await ownerApi.post(`/members/gym/${gym.id}/member/${member.id}/reinvite`);
      setNotice(`${member.full_name} için yeni davet kodu oluşturuldu: ${data.invite_code}`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Davet kodu yenilenemedi.');
    }
  }

  async function removeMember(member) {
    if (!window.confirm(`${member.full_name} adlı üyeyi silmek istediğinize emin misiniz?`)) return;
    setError('');
    setNotice('');
    try {
      await ownerApi.delete(`/members/gym/${gym.id}/member/${member.id}`);
      setNotice(`${member.full_name} silindi.`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Üye silinemedi.');
    }
  }

  function copyCode(code) {
    navigator.clipboard?.writeText(code);
    setNotice(`Davet kodu kopyalandı: ${code}`);
  }

  const filteredMembers = members.filter((m) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      m.full_name.toLowerCase().includes(q) ||
      m.phone_number.toLowerCase().includes(q)
    );
  });

  return (
    <div>
      <input
        ref={photoFileRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleOwnerPhotoSelected}
      />

      <div className="card-title-row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <h2 style={{ margin: 0 }}>Üyeler ({members.length})</h2>
        {members.length > 0 && (
          <input
            placeholder="İsim veya telefon ara..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              background: 'var(--surface)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: '8px 12px',
              minWidth: 220,
            }}
          />
        )}
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {loading ? (
        <p className="text-dim">Yükleniyor...</p>
      ) : members.length === 0 ? (
        <div className="card empty-state"><p>Henüz üye eklenmedi. &quot;Üye Davet Et&quot; sekmesinden başla.</p></div>
      ) : filteredMembers.length === 0 ? (
        <div className="card empty-state"><p>Aramanızla eşleşen üye bulunamadı.</p></div>
      ) : (
        <div className="card">
          {filteredMembers.map((m) => {
            const st = STATUS_LABELS[m.membership_status] || STATUS_LABELS.unknown;
            const inviteExpired = !m.invite_used_at && m.invite_code_expires_at && new Date(m.invite_code_expires_at) < new Date();
            const isEditing = editingMemberId === m.id;

            return (
              <div key={m.id} style={{ borderBottom: '1px solid var(--border)', padding: '14px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div
                    className="avatar"
                    style={{ cursor: 'pointer' }}
                    title="Fotoğraf yüklemek/değiştirmek için tıklayın"
                    onClick={() => triggerOwnerPhotoUpload(m)}
                  >
                    {m.photo_url
                      ? <img src={`${API_URL}${m.photo_url}`} alt={m.full_name} />
                      : m.full_name.slice(0, 2).toUpperCase()}
                  </div>

                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>{m.full_name}</span>
                      {m.status === 'suspended' && <span className="badge badge-danger">Askıda</span>}
                      {!m.invite_used_at && <span className="badge badge-muted">Kayıt bekliyor</span>}
                      {m.photo_url && <span className="badge badge-muted" title="Fotoğraf kilitli">🔒 Foto</span>}
                      {m.device_count > 1 && (
                        <span className="badge badge-warning" title="Çoklu cihaz risk sinyali">
                          ⚠ {m.device_count} cihaz
                        </span>
                      )}
                    </div>
                    <div className="text-dim text-sm mono">
                      {m.phone_number} · {m.package_type || 'Paket yok'}
                      {m.start_date && m.end_date && ` (${formatDateTR(m.start_date)} → ${formatDateTR(m.end_date)})`}
                    </div>

                    <div style={{ marginTop: 6, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="link-muted"
                        style={{ background: 'none', border: 'none', padding: 0, fontSize: '0.78rem' }}
                        onClick={() => triggerOwnerPhotoUpload(m)}
                      >
                        {m.photo_url ? '📷 Fotoğrafı değiştir' : '📷 Fotoğraf yükle'}
                      </button>
                      {m.photo_url && (
                        <button
                          type="button"
                          className="link-muted"
                          style={{ background: 'none', border: 'none', padding: 0, fontSize: '0.78rem' }}
                          onClick={() => unlockMemberPhoto(m)}
                        >
                          🔓 Fotoğraf kilidini aç
                        </button>
                      )}
                    </div>

                    {!m.invite_used_at && m.invite_code && (
                      <div className="text-sm" style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="text-dim">Davet kodu:</span>
                        <span className="mono" style={{ fontWeight: 700, color: inviteExpired ? 'var(--danger)' : 'var(--accent)' }}>
                          {m.invite_code}
                        </span>
                        {inviteExpired && <span className="badge badge-danger">Süresi dolmuş</span>}
                        <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '3px 8px', fontSize: '0.75rem' }} onClick={() => copyCode(m.invite_code)}>
                          Kopyala
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" style={{ padding: '3px 8px', fontSize: '0.75rem' }} onClick={() => regenerateInvite(m)}>
                          Kodu yenile
                        </button>
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className={`badge ${st.cls}`}>{st.label}</span>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => (isEditing ? setEditingMemberId(null) : startEditPackage(m))}
                    >
                      {isEditing ? 'İptal' : 'Paketi düzenle'}
                    </button>

                    {m.membership_id && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => toggleFreeze(m)}
                      >
                        {m.frozen ? 'Dondurmayı aç' : 'Dondur'}
                      </button>
                    )}

                    <button
                      type="button"
                      className={`btn btn-sm ${m.status === 'suspended' ? 'btn-secondary' : 'btn-danger'}`}
                      onClick={() => toggleStatus(m)}
                    >
                      {m.status === 'suspended' ? 'Aktifleştir' : 'Askıya al'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ color: 'var(--danger)' }}
                      onClick={() => removeMember(m)}
                    >
                      Sil
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <form
                    onSubmit={(e) => savePackage(e, m.id)}
                    style={{
                      marginTop: 12,
                      padding: 14,
                      borderRadius: 8,
                      background: 'var(--surface-raised)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="field-row" style={{ flexWrap: 'wrap' }}>
                      <div className="field" style={{ minWidth: 140 }}>
                        <label>Paket türü</label>
                        <input
                          required
                          value={editForm.package_type}
                          onChange={(e) => setEditForm({ ...editForm, package_type: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ minWidth: 140 }}>
                        <label>Başlangıç tarihi</label>
                        <input
                          required
                          type="date"
                          value={editForm.start_date}
                          onChange={(e) => setEditForm({ ...editForm, start_date: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ minWidth: 140 }}>
                        <label>Bitiş tarihi</label>
                        <input
                          required
                          type="date"
                          value={editForm.end_date}
                          onChange={(e) => setEditForm({ ...editForm, end_date: e.target.value })}
                        />
                      </div>
                    </div>
                    <button className="btn btn-primary btn-sm" style={{ width: 'auto' }}>Paketi kaydet</button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
