// Log setiap telemetri + FWI + hotspot ke SQLite (node:sqlite bawaan Node 24).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const COLS = ['received_at', 'device_ts', 'node_id', 'seq', 'gateway', 'temperature', 'humidity', 'sensor_valid',
  'rssi', 'snr', 'hop', 'via', 'hotspot', 'hotspot_source', 'fwi', 'fwi_category', 'ffmc', 'dmc', 'dc', 'isi', 'bui',
  'wind_speed', 'rainfall', 'ffmc_prev', 'dmc_prev', 'dc_prev', 'latitude', 'month', 'fwi_error'];
const TEXT = new Set(['received_at', 'device_ts', 'node_id', 'gateway', 'via', 'hotspot', 'hotspot_source', 'fwi_category', 'fwi_error']);

export function toRow(p, cfg, receivedAt) {
  const c = p.fwiComponents || {};
  const r = {
    received_at: receivedAt, device_ts: p.timestamp || null, node_id: p.nodeId, seq: p.seq, gateway: p.gateway,
    temperature: p.temperature, humidity: p.humidity, sensor_valid: p.sensorValid ? 1 : 0,
    rssi: p.rssi, snr: p.snr, hop: p.hop, via: p.via,
    hotspot: p.sensorValid ? p.hotspot : null,
    hotspot_source: !p.sensorValid || !p.hotspot ? null : ['FWI', 'XGBoost'].includes(p.riskSource) ? p.riskSource : 'aturan',
    fwi: p.fwi, fwi_category: p.fwiCategory, ffmc: c.FFMC, dmc: c.DMC, dc: c.DC, isi: c.ISI, bui: c.BUI,
    wind_speed: cfg?.wind_speed, rainfall: cfg?.rainfall, ffmc_prev: cfg?.ffmc_sebelumnya,
    dmc_prev: cfg?.dmc_sebelumnya, dc_prev: cfg?.dc_sebelumnya, latitude: cfg?.latitude, month: cfg?.month,
    fwi_error: p.fwiError
  };
  for (const k of COLS) if (r[k] === undefined) r[k] = null;
  return r;
}

export function openTelemetryLog(file) {
  let db, insert;
  const q = {};
  try {
    mkdirSync(dirname(file), { recursive: true });
    db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode=WAL');   // Python bisa membaca saat backend menulis
    db.exec(`CREATE TABLE IF NOT EXISTS telemetry (id INTEGER PRIMARY KEY,
      ${COLS.map(c => `${c} ${TEXT.has(c) ? 'TEXT' : 'REAL'}`).join(', ')});
      CREATE INDEX IF NOT EXISTS telemetry_node_time ON telemetry (node_id, received_at);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, time TEXT, type TEXT, node_id TEXT, message TEXT);`);
    insert = db.prepare(`INSERT INTO telemetry (${COLS.join(', ')}) VALUES (${COLS.map(c => ':' + c).join(', ')})`);
    q.event = db.prepare('INSERT INTO events (time, type, node_id, message) VALUES (?, ?, ?, ?)');
    q.events = db.prepare('SELECT time, type, node_id AS nodeId, message FROM events ORDER BY id DESC LIMIT ?');
    q.recent = db.prepare(`SELECT ${COLS.join(', ')} FROM telemetry WHERE node_id = ? ORDER BY id DESC LIMIT ?`);
    q.codes = db.prepare('SELECT received_at, ffmc, dmc, dc FROM telemetry WHERE node_id = ? AND ffmc IS NOT NULL ORDER BY id DESC LIMIT 1');
  } catch (e) {
    console.error('[Log] database telemetri tidak bisa dibuka, log nonaktif:', e.message);
    return { enabled: false, log: () => false, event: () => false, events: () => [], recent: () => [], lastCodes: () => null, close() {} };
  }
  return {
    enabled: true,
    log(p, cfg) {
      try { insert.run(toRow(p, cfg, new Date().toISOString())); return true; }
      catch (e) { console.error('[Log] gagal menulis telemetri:', e.message); return false; }
    },
    event(e) {
      try { q.event.run(e.time, e.type, e.nodeId ?? null, e.message); return true; }
      catch (err) { console.error('[Log] gagal menulis kejadian:', err.message); return false; }
    },
    events: (limit) => q.events.all(limit),
    recent: (nodeId, limit) => q.recent.all(nodeId, limit),
    /** Kode FFMC/DMC/DC terakhir yang dihitung untuk node ini (untuk rantai harian). */
    lastCodes: (nodeId) => q.codes.get(nodeId) || null,
    close() { db.close(); }
  };
}
