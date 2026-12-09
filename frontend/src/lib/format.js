// Format angka/waktu id-ID (1.md bagian 3.3)
export const fmtNum = (v, d = 1) =>
  v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))
    ? new Intl.NumberFormat('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v)
    : '-';
export const fmtTemp = (v) => (fmtNum(v) === '-' ? '-' : `${fmtNum(v)} °C`);
export const fmtPct = (v) => (fmtNum(v) === '-' ? '-' : `${fmtNum(v)}%`);
export const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }) + ' WIB' : '-';
export const fmtDateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Jakarta' }) + ' WIB' : '-';
export function fmtAgo(iso, now = Date.now()) {
  if (!iso) return 'Belum ada data';
  const s = Math.max(0, Math.round((now - new Date(iso)) / 1000));
  if (s < 60) return `${s} detik lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  return `${Math.floor(s / 3600)} jam lalu`;
}
export const STALE_MS = 45000;
export const isStale = (iso, now = Date.now()) => !iso || now - new Date(iso) > STALE_MS;
