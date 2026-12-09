import test from 'node:test';
import assert from 'node:assert/strict';
import { rollover, wibDate } from '../src/fwiDaily.js';

const CFG = { wind_speed: 10, rainfall: 5, ffmc_sebelumnya: 85, dmc_sebelumnya: 6, dc_sebelumnya: 15, latitude: -7.92, month: 12, codesDate: '2026-12-09' };
const LAST = { received_at: '2026-12-09T09:00:00Z', ffmc: 88.456, dmc: 8.1, dc: 22.04 };

test('tanggal WIB: 18:00 UTC sudah hari berikutnya', () => {
  assert.equal(wibDate('2026-12-09T16:59:00Z'), '2026-12-09');
  assert.equal(wibDate('2026-12-09T17:00:00Z'), '2026-12-10');
});

test('hari berganti: kode kemarin = hasil terakhir kemarin, hujan 0, bulan ikut', () => {
  const r = rollover(CFG, LAST, '2027-01-01');
  assert.deepEqual([r.ffmc_sebelumnya, r.dmc_sebelumnya, r.dc_sebelumnya, r.rainfall, r.month, r.codesDate],
    [88.46, 8.1, 22.04, 0, 1, '2027-01-01']);
  assert.equal(r.wind_speed, 10);
});

test('hari yang sama, tanpa hitungan, atau hitungan basi: tidak berubah', () => {
  assert.equal(rollover(CFG, LAST, '2026-12-09'), null);
  assert.equal(rollover(CFG, null, '2026-12-10'), null);
  assert.equal(rollover({ ...CFG, codesDate: '2026-12-10' }, LAST, '2026-12-11'), null);
  assert.equal(rollover({ ...CFG, codesDate: undefined }, LAST, '2026-12-10'), null);
});
