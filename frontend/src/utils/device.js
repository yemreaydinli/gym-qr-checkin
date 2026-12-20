const FP_STORAGE_KEY = 'qrgym_device_fp';

function randomHex(bytes = 12) {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Cihaz bazlı kalıcı parmak izi (fingerprint) üretir ve localStorage'da saklar.
 * Çoklu cihaz kullanımını salon sahibine risk sinyali olarak iletmek için kullanılır.
 */
export function getDeviceFingerprint() {
  try {
    let existing = localStorage.getItem(FP_STORAGE_KEY);
    if (existing) return existing;

    const platform = typeof navigator !== 'undefined'
      ? [navigator.platform, screen?.width, screen?.height].filter(Boolean).join('-')
      : 'web';
    existing = `fp_${platform}_${randomHex(10)}`.slice(0, 120);
    localStorage.setItem(FP_STORAGE_KEY, existing);
    return existing;
  } catch {
    return `fp_ephemeral_${randomHex(10)}`;
  }
}

/** YYYY-MM-DD tarih dizgesini Türkçe GG.AA.YYYY biçimine çevirir (saat dilimi kayması olmadan). */
export function formatDateTR(dateStr) {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}
