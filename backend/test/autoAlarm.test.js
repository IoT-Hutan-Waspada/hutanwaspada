import test from 'node:test';
import assert from 'node:assert/strict';
import { autoCommand } from '../src/autoAlarm.js';

const P = { riskSource: 'XGBoost', sensorValid: true, hotspot: 'TINGGI', fireState: 'NORMAL' };

test('TINGGI dan SANGAT TINGGI menyalakan LED merah + sprinkler', () => {
  assert.equal(autoCommand(P), 'fire');
  assert.equal(autoCommand({ ...P, hotspot: 'SANGAT TINGGI' }), 'fire');
  assert.equal(autoCommand({ ...P, fireState: 'PEMULIHAN' }), 'fire');
});

test('sudah menyala: tidak kirim ulang', () => {
  for (const s of ['INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN']) assert.equal(autoCommand({ ...P, fireState: s }), null);
});

test('SEDANG atau RENDAH: kirim perintah mati bila LED/sprinkler masih menyala', () => {
  for (const h of ['SEDANG', 'RENDAH']) {
    for (const s of ['INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN', 'PEMULIHAN']) assert.equal(autoCommand({ ...P, hotspot: h, fireState: s }), 'reset');
    assert.equal(autoCommand({ ...P, hotspot: h, fireState: 'NORMAL' }), null);
  }
});

test('ditahan setelah padam manual, kecuali untuk mematikan', () => {
  assert.equal(autoCommand(P, true), null);
  assert.equal(autoCommand({ ...P, hotspot: 'SEDANG', fireState: 'PEMADAMAN' }, true), 'reset');
});

test('belum dihitung, bukan XGBoost, atau sensor gagal: tidak ada perintah', () => {
  assert.equal(autoCommand({ ...P, hotspot: null, riskSource: null, fireState: 'PEMADAMAN' }), null);
  assert.equal(autoCommand({ ...P, riskSource: 'FWI' }), null);
  assert.equal(autoCommand({ ...P, sensorValid: false }), null);
});
