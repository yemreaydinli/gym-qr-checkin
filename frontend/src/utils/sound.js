let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/** Tarayıcı otomatik ses kısıtını kullanıcı tıklamasıyla açar. */
export function unlockAudio() {
  getAudioContext();
}

function playTone(ctx, { freq, startOffset, duration, type = 'sine', peakGain = 0.22 }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + startOffset;

  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/**
 * Turnike tarzı sesli geri bildirim:
 * - Başarılı giriş: net çift tonlu yükselen onay sesi
 * - Başarısız giriş: dikkat çekici çift düşük uyarı sesi
 */
export function playCheckinSound(isSuccess) {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (isSuccess) {
      playTone(ctx, { freq: 880, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.25 });
      playTone(ctx, { freq: 1318.5, startOffset: 0.11, duration: 0.22, type: 'triangle', peakGain: 0.28 });
    } else {
      playTone(ctx, { freq: 240, startOffset: 0, duration: 0.15, type: 'sawtooth', peakGain: 0.2 });
      playTone(ctx, { freq: 180, startOffset: 0.19, duration: 0.26, type: 'sawtooth', peakGain: 0.22 });
    }
  } catch {
    // Ses API desteklenmiyorsa sessizce geç
  }
}
