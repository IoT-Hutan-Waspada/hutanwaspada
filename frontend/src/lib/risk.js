// Skala risiko tunggal + warna status untuk tema terang. Satu-satunya tempat warna status di JS.
export const RISK = [
  { key: 'RENDAH', label: 'Rendah', color: '#187A4A', shape: 'circle' },
  { key: 'SEDANG', label: 'Sedang', color: '#866300', shape: 'triangle' },
  { key: 'TINGGI', label: 'Tinggi', color: '#B04A0C', shape: 'triangle-alert' },
  { key: 'SANGAT TINGGI', label: 'Sangat Tinggi', color: '#C02A22', shape: 'diamond-alert' }
];
export const LEVELS = RISK.map((r) => r.key);
export const riskOf = (k) => (k == null ? null : RISK.find((r) => r.key === String(k).toUpperCase()) ?? null);
export const COLOR = { info: '#1B6E9E', ok: '#187A4A', warn: '#866300', danger: '#C02A22', unknown: '#5C6961', muted: '#4E5C53' };
export const FIRE = {
  NORMAL: COLOR.muted, INDIKASI: RISK[1].color, TERKONFIRMASI: RISK[3].color,
  PEMADAMAN: RISK[3].color, PEMULIHAN: COLOR.info
};
export const ALARM_STATES = ['INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN'];
export const HIGH = ['TINGGI', 'SANGAT TINGGI'];
