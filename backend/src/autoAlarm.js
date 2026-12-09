// Alarm otomatis dari klasifikasi XGBoost: TINGGI / SANGAT TINGGI -> LED kebakaran + LED selenoid.
// Memakai state machine firmware NODE-02: 'fire' -> INDIKASI (10 s) -> TERKONFIRMASI -> PEMADAMAN
// (kedua LED nyala); 'clear' -> PEMULIHAN (selenoid 30 s) -> NORMAL.
export const HIGH = new Set(['TINGGI', 'SANGAT TINGGI']);
const ALARM = new Set(['INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN']);

/** Perintah yang perlu dikirim untuk telemetri ini: 'fire' | 'clear' | null.
 *  autoStarted = alarm node ini dinyalakan oleh sistem (alarm manual tidak dimatikan otomatis).
 *  muted = operator me-reset/memadamkan manual: jangan nyalakan lagi sampai risiko turun di bawah TINGGI. */
export function autoCommand(p, autoStarted, muted = false) {
  if (p.riskSource !== 'XGBoost' || !p.sensorValid) return null;
  if (HIGH.has(p.hotspot)) return ALARM.has(p.fireState) || muted ? null : 'fire';
  return autoStarted && ALARM.has(p.fireState) ? 'clear' : null;
}
