import test from 'node:test';
import assert from 'node:assert/strict';
import { autoCommand } from '../src/autoAlarm.js';

const P = { riskSource: 'XGBoost', sensorValid: true, hotspot: 'TINGGI', fireState: 'NORMAL' };

test('TINGGI dan SANGAT TINGGI menyalakan alarm', () => {
  assert.equal(autoCommand(P, false), 'fire');
  assert.equal(autoCommand({ ...P, hotspot: 'SANGAT TINGGI' }, false), 'fire');
  assert.equal(autoCommand({ ...P, fireState: 'PEMULIHAN' }, true), 'fire');
});

test('alarm sudah aktif: tidak kirim ulang', () => {
  for (const s of ['INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN']) assert.equal(autoCommand({ ...P, fireState: s }, true), null);
});

test('turun di bawah TINGGI: matikan hanya alarm otomatis', () => {
  const low = { ...P, hotspot: 'SEDANG', fireState: 'PEMADAMAN' };
  assert.equal(autoCommand(low, true), 'clear');
  assert.equal(autoCommand(low, false), null);
  assert.equal(autoCommand({ ...low, fireState: 'NORMAL' }, true), null);
});

test('setelah reset/clear manual: alarm otomatis ditahan selama risiko tetap tinggi', () => {
  assert.equal(autoCommand(P, false, true), null);
  assert.equal(autoCommand({ ...P, fireState: 'PEMULIHAN' }, false, true), null);
  assert.equal(autoCommand({ ...P, hotspot: 'SEDANG', fireState: 'PEMADAMAN' }, true, true), 'clear');
});

test('bukan dari XGBoost atau sensor gagal: tidak ada perintah', () => {
  assert.equal(autoCommand({ ...P, riskSource: 'FWI' }, false), null);
  assert.equal(autoCommand({ ...P, sensorValid: false }, false), null);
});
