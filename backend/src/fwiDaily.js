// Rantai harian FWI (CFFDRS): kode "kemarin" hari ini = FFMC/DMC/DC terakhir yang dihitung kemarin.
// Tanpa ini kode kemarin diam di satu angka dan FWI tidak pernah berkembang mengikuti cuaca.
export const START_CODES = { ffmc_sebelumnya: 85, dmc_sebelumnya: 6, dc_sebelumnya: 15 }; // nilai awal standar CFFDRS

/** Tanggal WIB (UTC+7) dalam bentuk YYYY-MM-DD. */
export const wibDate = (d = new Date()) => new Date(new Date(d).getTime() + 7 * 3600e3).toISOString().slice(0, 10);

const r2 = (v) => Math.round(v * 100) / 100;

/** Konfigurasi baru bila hari berganti dan ada hasil hitung dari hari sebelumnya; selain itu null.
 *  last = { received_at, ffmc, dmc, dc } baris telemetri terakhir yang punya FWI. */
export function rollover(cfg, last, today) {
  if (!cfg?.codesDate || cfg.codesDate >= today || !last) return null;
  const lastDay = wibDate(last.received_at);
  if (lastDay >= today || lastDay < cfg.codesDate) return null; // belum ada hitungan sejak kode terakhir berlaku
  // shortcut: hujan 24 jam direset 0 tiap hari (tidak ada sensor hujan); operator isi ulang bila hujan
  return { ...cfg, ffmc_sebelumnya: r2(last.ffmc), dmc_sebelumnya: r2(last.dmc), dc_sebelumnya: r2(last.dc),
    rainfall: 0, month: Number(today.slice(5, 7)), codesDate: today, updatedAt: new Date().toISOString() };
}
