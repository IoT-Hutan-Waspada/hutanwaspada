import { config } from './config.js';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Server } from 'socket.io';
import { openTelemetryLog, COLS } from './telemetryLog.js';
import { rollover, wibDate } from './fwiDaily.js';
import { autoCommand, HIGH } from './autoAlarm.js';
import { startMqtt, sendCommand, hasModel, getLastPayloads, getLastGateway } from './mqtt.js';

const app = express(); app.use(cors()); app.use(express.json());
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const nodeIds = new Set(config.nodeIds);
const physical = new Set(config.physicalNodes);
const lastCmdAt = new Map();               // pembatas laju perintah
// Klasifikasi XGBoost hanya dihitung saat diminta (Simpan parameter / Hitung FWI), bukan tiap telemetri.
// shortcut: disimpan di memori, hilang saat backend restart; simpan ke file bila perlu bertahan
const xgbState = new Map();                // nodeId -> hasil XGBoost terakhir
const NO_XGB = { hotspot: null, riskLevel: null, riskSource: null, confidence: null, xgbProba: null, satellite: null, xgbAt: null };
const xgbOf = (id) => xgbState.get(id) || NO_XGB;
const autoMuted = new Set();               // node yang di-reset/dipadamkan operator: alarm otomatis ditahan

app.post('/api/nodes/:id/cmd', (req, res) => {
  const { id } = req.params; const { cmd } = req.body || {};
  if (!physical.has(id)) return res.status(400).json({ error: 'node bukan perangkat fisik' });
  if (!['fire', 'clear', 'reset', 'water_empty', 'water_ok'].includes(cmd)) return res.status(400).json({ error: 'cmd tidak valid' });
  if (Date.now() - (lastCmdAt.get(id) || 0) < 2000) return res.status(429).json({ error: 'terlalu cepat' });
  try {
    sendCommand(id, cmd); lastCmdAt.set(id, Date.now());
    // reset/clear manual menang atas alarm otomatis; tanpa ini XGBoost langsung mengirim 'fire' lagi
    if (cmd === 'fire') autoMuted.delete(id); else if (cmd === 'clear' || cmd === 'reset') autoMuted.add(id);
    if (cmd === 'reset') { xgbState.delete(id); publishXgb(id); }   // reset juga mengosongkan klasifikasi
    io.emit('cmd-sent', { nodeId: id, cmd, timestamp: new Date().toISOString() });
    event('info', id, `Perintah ${cmd.toUpperCase()} dikirim dari web`);
    res.json({ ok: true });
  } catch (e) { res.status(503).json({ error: e.message }); }
});

/* ===== Fire Weather Index =====
 * Suhu & RH selalu dari telemetri DHT22. Angin, hujan, kode hari sebelumnya,
 * latitude dan bulan tidak diukur DHT22, jadi diisi operator per node dan
 * disimpan ke file. Tanpa parameter itu FWI tidak dihitung (tidak ada nilai karangan). */
const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v) || 0));
const fwiConfigs = new Map(Object.entries(loadFwiConfigs()));
const lastFwi = new Map();                 // nodeId -> hasil FWI terakhir
const telemetryLog = openTelemetryLog(config.telemetryDb);

/* ===== Riwayat kejadian (SQLite) + notifikasi ke web ===== */
const EVENT_TYPES = new Set(['info', 'warning', 'danger', 'pump']);
function event(type, nodeId, message) {
  const e = { time: new Date().toISOString(), type, nodeId: nodeId || null, message };
  telemetryLog.event(e); io.emit('event', e);
}
const seen = new Map();   // nodeId/kunci -> nilai terakhir, agar kejadian dicatat hanya saat berubah
const changed = (key, v) => { const prev = seen.get(key); seen.set(key, v); return prev !== undefined && prev !== v; };

function loadFwiConfigs() {
  try { return JSON.parse(readFileSync(config.fwiConfigFile, 'utf8')); } catch { return {}; }
}
function saveFwiConfigs() {
  mkdirSync(dirname(config.fwiConfigFile), { recursive: true });
  writeFileSync(config.fwiConfigFile, JSON.stringify(Object.fromEntries(fwiConfigs), null, 2));
}

async function callFwi(path, body) {
  const response = await fetch(`${config.fwiServiceUrl}${path}`, body === undefined ? { signal: AbortSignal.timeout(5000) } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
  });
  return { status: response.status, ok: response.ok, data: await response.json() };
}

app.get('/api/fwi/config/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const cfg = fwiConfigs.get(req.params.id);
  res.json({ nodeId: req.params.id, configured: !!cfg, ...(cfg || {}) });
});
app.post('/api/fwi/config/:id', async (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const b = req.body || {};
  const month = Math.round(Number(b.month));
  if (!(month >= 1 && month <= 12)) return res.status(400).json({ error: 'month harus 1-12' });
  const cfg = {
    wind_speed: clamp(b.wind_speed, 0, 300), rainfall: clamp(b.rainfall, 0, 1000),
    ffmc_sebelumnya: clamp(b.ffmc_sebelumnya, 0, 101), dmc_sebelumnya: clamp(b.dmc_sebelumnya, 0, 500),
    dc_sebelumnya: clamp(b.dc_sebelumnya, 0, 2000), latitude: clamp(b.latitude, -90, 90),
    month, updatedAt: new Date().toISOString(), codesDate: wibDate()
  };
  if (!cfg.ffmc_sebelumnya && !cfg.dmc_sebelumnya && !cfg.dc_sebelumnya)
    return res.status(400).json({ error: 'FFMC/DMC/DC kemarin tidak boleh 0 semua. Pakai nilai awal standar 85, 6 dan 15.' });
  fwiConfigs.set(req.params.id, cfg);
  try { saveFwiConfigs(); } catch (e) { console.error('Gagal menyimpan konfigurasi FWI:', e.message); }
  io.emit('fwi-config', { nodeId: req.params.id, ...cfg });
  res.json({ ok: true, nodeId: req.params.id, ...cfg });
  event('info', req.params.id, `Parameter FWI disimpan (FFMC/DMC/DC kemarin ${cfg.ffmc_sebelumnya}/${cfg.dmc_sebelumnya}/${cfg.dc_sebelumnya})`);
  // klasifikasi dihitung sekali dengan DHT22 terakhir node ini
  const p = getLastPayloads().find(x => x.nodeId === req.params.id && x.loraConnected && x.sensorValid);
  if (!p) return;
  const { updatedAt, codesDate, ...params } = cfg;
  try { const r = await callFwi('/predict', { temperature: p.temperature, humidity: p.humidity, ...params }); if (r.ok && r.data.xgb) setXgb(req.params.id, r.data.xgb); }
  catch { /* layanan FWI mati: klasifikasi lama tetap */ }
});

app.get('/api/events', (req, res) => res.json(telemetryLog.events(Math.min(500, Math.max(1, Number(req.query.limit) || 100)))));
// Kejadian dari web (mis. level air simulasi)
app.post('/api/events', (req, res) => {
  const { type, nodeId, message } = req.body || {};
  if (!EVENT_TYPES.has(type) || typeof message !== 'string' || !message || message.length > 200) return res.status(400).json({ error: 'kejadian tidak valid' });
  if (nodeId != null && !nodeIds.has(nodeId)) return res.status(400).json({ error: 'node tidak dikenal' });
  event(type, nodeId, message); res.json({ ok: true });
});
// Log telemetri DHT22 per node; ?format=csv untuk unduhan
app.get('/api/telemetry/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const rows = telemetryLog.recent(req.params.id, Math.min(5000, Math.max(1, Number(req.query.limit) || 200)));
  if (req.query.format !== 'csv') return res.json(rows);
  const cell = (v) => v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  res.type('text/csv').attachment(`telemetri-${req.params.id}.csv`)
    .send([COLS.join(','), ...rows.map(r => COLS.map(c => cell(r[c])).join(','))].join('\n'));
});

// Proxy ke layanan Python agar file .pkl tidak dijalankan di Node.js
app.get('/api/fwi/health', async (_, res) => {
  try { const r = await callFwi('/health'); res.status(r.status).json(r.data); }
  catch { res.status(503).json({ status: 'unavailable', error: 'Layanan Python FWI tidak dapat dihubungi' }); }
});
app.post('/api/fwi/predict', async (req, res) => {
  const { nodeId, ...body } = req.body || {};
  try {
    const r = await callFwi('/predict', body); res.status(r.status).json(r.data);
    if (nodeIds.has(nodeId) && r.ok && r.data.xgb) setXgb(nodeId, r.data.xgb);   // tombol Hitung: jadi klasifikasi node
  }
  catch { res.status(503).json({ error: 'Layanan Python FWI tidak dapat dihubungi. Pastikan service FWI berjalan.' }); }
});

// Peta heatmap folium dari klasifikasi terakhir tiap node (dirender layanan Python)
app.get('/api/heatmap', async (_, res) => {
  // node offline / DHT22 gagal tidak digambar; node online yang belum diklasifikasi tampil RENDAH (hijau) sebagai titik awal
  const points = getLastPayloads().filter(p => p.loraConnected && p.sensorValid).map(p => {
    const x = xgbOf(p.nodeId);
    return x.hotspot ? { nodeId: p.nodeId, hotspot: x.hotspot, confidence: x.confidence, source: x.riskSource, fireState: p.fireState }
      : { nodeId: p.nodeId, hotspot: 'RENDAH', source: 'belum dihitung', fireState: p.fireState };
  });
  try {
    const r = await fetch(`${config.fwiServiceUrl}/heatmap`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }), signal: AbortSignal.timeout(10000) });
    res.status(r.status).type('html').send(await r.text());
  } catch { res.status(503).type('html').send('<p style="font-family:sans-serif">Layanan peta (Python) tidak dapat dihubungi.</p>'); }
});

function setXgb(id, x) {
  autoMuted.delete(id);                    // hitungan baru diminta operator: tahanan alarm dilepas
  xgbState.set(id, { hotspot: x.label, riskLevel: x.label, riskSource: 'XGBoost', confidence: x.confidence, xgbProba: x.proba,
    satellite: { date: x.satellite_date, ndvi: x.ndvi, ndmi: x.ndmi, ndmiDryPct: x.ndmi_dry_pct }, xgbAt: new Date().toISOString() });
  publishXgb(id);
  const h = x.label;
  if (changed(`hotspot:${id}`, h)) event(h === 'SANGAT TINGGI' ? 'danger' : h === 'TINGGI' ? 'warning' : 'info', id, `Klasifikasi XGBoost dihitung: ${h}`);
}
// kirim klasifikasi baru ke dasbor sekarang, tanpa menunggu telemetri berikutnya
function publishXgb(id) {
  const f = lastFwi.get(id); if (f) lastFwi.set(id, { ...f, ...xgbOf(id) });
  const last = getLastPayloads().find(p => p.nodeId === id);
  if (!last) return;
  const merged = { ...last, ...(f || {}), ...xgbOf(id) };
  io.emit('telemetry', merged);
  if (last.loraConnected) autoAlarmFor(merged);   // LED/sprinkler langsung mengikuti hasil baru
}

async function withFwi(p) {
  if (!p.sensorValid || !Number.isFinite(p.temperature) || !Number.isFinite(p.humidity)) return { ...p, ...xgbOf(p.nodeId) };
  const cfg = fwiConfigs.get(p.nodeId);
  if (!cfg) return { ...p, ...xgbOf(p.nodeId), fwiError: 'Parameter cuaca FWI node ini belum diisi' };
  const next = rollover(cfg, telemetryLog.lastCodes(p.nodeId), wibDate());
  if (next) {
    fwiConfigs.set(p.nodeId, next);
    try { saveFwiConfigs(); } catch (e) { console.error('Gagal menyimpan konfigurasi FWI:', e.message); }
    io.emit('fwi-config', { nodeId: p.nodeId, ...next });
    event('info', p.nodeId, `Hari baru: kode FWI kemarin diperbarui otomatis (FFMC ${next.ffmc_sebelumnya}, DMC ${next.dmc_sebelumnya}, DC ${next.dc_sebelumnya}); hujan 24 jam direset 0`);
    return withFwi(p);
  }
  const { updatedAt, codesDate, ...params } = cfg;
  try {
    // tiap telemetri hanya FWI; klasifikasi memakai hasil XGBoost terakhir yang diminta
    const r = await callFwi('/predict', { temperature: p.temperature, humidity: p.humidity, ...params, skip_xgb: true });
    if (!r.ok || !r.data.ok) { lastFwi.delete(p.nodeId); return { ...p, ...xgbOf(p.nodeId), fwiError: r.data.detail || r.data.error || 'FWI gagal dihitung' }; }
    const fwi = {
      fwi: r.data.fwi, fwiCategory: r.data.category, fwiComponents: r.data.components,
      fwiSource: r.data.source, fwiUpdatedAt: new Date().toISOString(), fwiError: null, ...xgbOf(p.nodeId)
    };
    lastFwi.set(p.nodeId, fwi);
    return { ...p, ...fwi };
  } catch { lastFwi.delete(p.nodeId); return { ...p, ...xgbOf(p.nodeId), fwiError: 'Layanan FWI tidak tersedia' }; }
}

app.get('/health', (_, res) => res.json({ status: 'ok', service: 'rimbawaspada-api', mqtt: global.mqttConnected === true }));
app.get('/api/status', (_, res) => res.json({
  mqttConnected: global.mqttConnected === true,
  classifier: hasModel() ? 'ml' : 'rule',
  physicalNodes: [...physical]
}));

io.on('connection', (s) => {
  s.emit('system-status', { mqttConnected: global.mqttConnected === true });
  s.emit('fwi-config-all', Object.fromEntries(fwiConfigs));
  // Kirim kondisi terakhir agar dashboard yang baru dibuka tidak kosong
  getLastPayloads().forEach(p => s.emit('telemetry', { ...p, ...(lastFwi.get(p.nodeId) || {}), ...xgbOf(p.nodeId) }));
  const g = getLastGateway(); if (g) s.emit('gateway-status', g);
});

// Berbasis state: perintah yang hilang dikirim ulang di telemetri berikutnya (±14 s)
function autoAlarmFor(p) {
  const id = p.nodeId;
  if (p.hotspot && !HIGH.has(p.hotspot)) autoMuted.delete(id);   // risiko turun: alarm otomatis aktif lagi
  const cmd = physical.has(id) ? autoCommand(p, autoMuted.has(id)) : null;
  if (!cmd || Date.now() - (lastCmdAt.get(id) || 0) < 2000) return;
  try {
    sendCommand(id, cmd); lastCmdAt.set(id, Date.now());
    console.log(`[Auto] ${id}: XGBoost ${p.hotspot} -> ${cmd}`);
    io.emit('cmd-sent', { nodeId: id, cmd, auto: true, hotspot: p.hotspot, timestamp: new Date().toISOString() });
    event(cmd === 'fire' ? 'danger' : 'info', id, cmd === 'fire' ? `XGBoost ${p.hotspot}: LED kebakaran + selenoid dinyalakan otomatis` : `XGBoost ${p.hotspot}: LED kebakaran dan sprinkler dimatikan`);
  } catch (e) { console.error('[Auto] gagal kirim perintah:', e.message); }
}

startMqtt({
  onTelemetry: async (p) => {
    // event OFFLINE buatan backend tidak dicatat, hanya telemetri asli
    if (changed(`online:${p.nodeId}`, !!p.loraConnected)) event(p.loraConnected ? 'info' : 'warning', p.nodeId, p.loraConnected ? 'Node kembali ONLINE' : 'Node OFFLINE, tidak ada telemetri');
    if (!p.loraConnected) return io.emit('telemetry', { ...p, ...(lastFwi.get(p.nodeId) || {}), ...xgbOf(p.nodeId) });
    if (changed(`sensor:${p.nodeId}`, !!p.sensorValid)) event(p.sensorValid ? 'info' : 'warning', p.nodeId, p.sensorValid ? 'Sensor DHT22 kembali terbaca' : 'Sensor DHT22 gagal dibaca');
    const enriched = await withFwi(p);
    if (enriched.hotspot && changed(`hotspot:${p.nodeId}`, enriched.hotspot))
      event(enriched.hotspot === 'SANGAT TINGGI' ? 'danger' : enriched.hotspot === 'TINGGI' ? 'warning' : 'info', p.nodeId,
        `Klasifikasi ${enriched.riskSource || ''} berubah menjadi ${enriched.hotspot} (FWI ${Number.isFinite(enriched.fwi) ? enriched.fwi.toFixed(2) : '-'}, ${p.temperature} °C, RH ${p.humidity}%)`);
    io.emit('telemetry', enriched);
    telemetryLog.log(enriched, fwiConfigs.get(p.nodeId) || null);
    autoAlarmFor(enriched);
  },
  onAlert: (p) => { io.emit('alert', p); event(p.fireState === 'NORMAL' ? 'info' : p.fireState === 'PEMADAMAN' || p.fireState === 'PEMULIHAN' ? 'pump' : 'danger', p.nodeId, `${p.fireState}. ${p.arahan}`); },
  onCmdAck: (a) => { io.emit('cmd-ack', a); event(a.status === 'delivered' ? 'info' : 'warning', a.nodeId, `Perintah ${a.cmd}: ${a.status === 'delivered' ? 'diterima node' : 'GAGAL (tidak ada ACK)'}`); },
  onGateway: (g) => { io.emit('gateway-status', g); if (changed('gateway', g.status)) event(g.status === 'online' ? 'info' : 'warning', null, `Gateway ${g.id || ''} ${g.status === 'online' ? 'terhubung' : 'terputus'}`); },
  onStatus: (connected) => io.emit('system-status', { mqttConnected: connected })
});

httpServer.listen(config.port, () => console.log(`RIMBAWASPADA API berjalan di http://localhost:${config.port}`));
