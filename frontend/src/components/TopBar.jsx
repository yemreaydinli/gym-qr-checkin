import { Link } from 'react-router-dom';

export default function TopBar({ title, onLogout, right, brandTo = '/' }) {
  return (
    <div className="topbar">
      <Link to={brandTo} className="brand" style={{ textDecoration: 'none' }}>
        <span className="brand-mark">Q</span>
        <span>{title || 'QR Giriş'}</span>
      </Link>
      <div className="topbar-actions">
        {right}
        {onLogout && (
          <button className="btn btn-ghost btn-sm" onClick={onLogout}>Çıkış yap</button>
        )}
      </div>
    </div>
  );
}
