import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openTelemetryLog, toRow } from '../src/telemetryLog.js';

const tmpFile = () => join(tmpdir(), `tlog-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
const readAll = (f) => new DatabaseSync(f).prepare('SELECT * FROM telemetry ORDER BY id').all();
const P = { nodeId: 'NODE-02', seq: 12, gateway: 'NODE-03', temperature: 33.5, humidity: 55, sensorValid: true,
  rssi: -97, snr: 7.5, hop: 1, via: 'NODE-02', timestamp: '2026-12-09T03:00:00Z', hotspot: 'TINGGI', riskSource: 'FWI',
  fwi: 7.2, fwiCategory: 'Tinggi', fwiComponents: { FFMC: 88.3, DMC: 8.65, DC: 22.2, ISI: 5.56, BUI: 8.77, FWI: 7.2 }, fwiError: null };
const CFG = { wind_speed: 10, rainfall: 0, ffmc_sebelumnya: 85, dmc_sebelumnya: 6, dc_sebelumnya: 15, latitude: -7.92, month: 12, updatedAt: 'x' };

test('baris lengkap dengan FWI', () => {
  const f = tmpFile(); assert.equal(openTelemetryLog(f).log(P, CFG), true);
  const r = readAll(f)[0];
  assert.equal(r.node_id, 'NODE-02'); assert.equal(r.device_ts, '2026-12-09T03:00:00Z');
  assert.equal(r.hotspot, 'TINGGI'); assert.equal(r.hotspot_source, 'FWI');
  assert.equal(r.ffmc, 88.3); assert.equal(r.fwi, 7.2); assert.equal(r.wind_speed, 10); assert.equal(r.ffmc_prev, 85);
  assert.equal(r.sensor_valid, 1); assert.match(r.received_at, /^\d{4}-\d\d-\d\dT.*Z$/);
});

test('hotspot dari XGBoost tercatat sumbernya', () => {
  assert.equal(toRow({ ...P, riskSource: 'XGBoost', hotspot: 'SANGAT TINGGI' }, CFG, 't').hotspot_source, 'XGBoost');
});

test('FWI tidak dihitung: parameter NULL, alasan tercatat, sumber aturan', () => {
  const f = tmpFile();
  openTelemetryLog(f).log({ ...P, riskSource: undefined, hotspot: 'SEDANG', fwi: undefined, fwiCategory: undefined,
    fwiComponents: undefined, fwiError: 'Parameter cuaca FWI node ini belum diisi' }, null);
  const r = readAll(f)[0];
  assert.equal(r.fwi, null); assert.equal(r.wind_speed, null); assert.equal(r.hotspot_source, 'aturan');
  assert.equal(r.fwi_error, 'Parameter cuaca FWI node ini belum diisi');
});

test('sensor gagal: suhu/RH/hotspot NULL', () => {
  const f = tmpFile();
  openTelemetryLog(f).log({ ...P, sensorValid: false, temperature: null, humidity: null, hotspot: 'RENDAH',
    riskSource: undefined, fwi: undefined, fwiComponents: undefined }, CFG);
  const r = readAll(f)[0];
  assert.equal(r.temperature, null); assert.equal(r.hotspot, null); assert.equal(r.hotspot_source, null); assert.equal(r.sensor_valid, 0);
});

test('mode WAL', () => {
  const f = tmpFile(); openTelemetryLog(f);
  assert.equal(new DatabaseSync(f).prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
});

test('path tidak valid: logger nonaktif, tidak melempar', () => {
  const db = openTelemetryLog(join(tmpdir(), 'x\0bad', 'a.db'));
  assert.equal(db.enabled, false); assert.equal(db.log(P, CFG), false);
});

test('tulis setelah ditutup: false, tidak melempar', () => {
  const db = openTelemetryLog(tmpFile()); db.close();
  assert.equal(db.log(P, CFG), false);
});

test('kejadian, log terbaru dan kode FWI terakhir', () => {
  const f = tmpFile(), log = openTelemetryLog(f);
  log.log(P, CFG); log.log({ ...P, seq: 13, fwiComponents: { ...P.fwiComponents, FFMC: 90 } }, CFG);
  assert.equal(log.event({ time: 't1', type: 'danger', nodeId: 'NODE-02', message: 'api' }), true);
  assert.deepEqual(log.events(5).map(e => ({ ...e })), [{ time: 't1', type: 'danger', nodeId: 'NODE-02', message: 'api' }]);
  assert.deepEqual(log.recent('NODE-02', 10).map(r => r.seq), [13, 12]);
  assert.equal(log.lastCodes('NODE-02').ffmc, 90);
  assert.equal(log.lastCodes('NODE-99'), null);
  log.close();
});
