// LED dan sprinkler NODE-02 mengikuti klasifikasi XGBoost:
// TINGGI / SANGAT TINGGI -> 'fire' (firmware langsung PEMADAMAN: LED merah + sprinkler nyala);
// SEDANG / RENDAH -> 'reset' (NORMAL: semua LED dan sprinkler langsung mati).
export const HIGH = new Set(['TINGGI', 'SANGAT TINGGI']);
const ALARM = new Set(['INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN']);
const LED_ON = new Set([...ALARM, 'PEMULIHAN']);   // PEMULIHAN: sprinkler masih menyala 30 s

/** Perintah yang perlu dikirim untuk telemetri ini: 'fire' | 'reset' | null.
 *  muted = operator memadamkan manual (clear): jangan nyalakan lagi sampai dihitung ulang. */
export function autoCommand(p, muted = false) {
  if (p.riskSource !== 'XGBoost' || !p.sensorValid) return null;
  if (HIGH.has(p.hotspot)) return ALARM.has(p.fireState) || muted ? null : 'fire';
  return LED_ON.has(p.fireState) ? 'reset' : null;
}
