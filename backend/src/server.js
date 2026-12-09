import { config } from './config.js';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Server } from 'socket.io';
import { startMqtt, sendCommand, hasModel, getLastPayloads, getLastGateway } from './mqtt.js';

const app = express(); app.use(cors()); app.use(express.json());
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const nodeIds = new Set(config.nodeIds);
const physical = new Set(config.physicalNodes);
const lastCmdAt = new Map();               // pembatas laju perintah

// Lindungi endpoint perintah dengan API key sederhana
const requireKey = (req, res, next) =>
  config.apiKey && req.get('x-api-key') === config.apiKey
    ? next() : res.status(401).json({ error: 'unauthorized' });

app.post('/api/nodes/:id/cmd', requireKey, (req, res) => {
  const { id } = req.params; const { cmd } = req.body || {};
  if (!physical.has(id)) return res.status(400).json({ error: 'node bukan perangkat fisik' });
  if (!['fire', 'clear', 'reset'].includes(cmd)) return res.status(400).json({ error: 'cmd tidak valid' });
  if (Date.now() - (lastCmdAt.get(id) || 0) < 2000) return res.status(429).json({ error: 'terlalu cepat' });
  try {
    sendCommand(id, cmd); lastCmdAt.set(id, Date.now());
    io.emit('cmd-sent', { nodeId: id, cmd, timestamp: new Date().toISOString() });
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
app.post('/api/fwi/config/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const b = req.body || {};
  const month = Math.round(Number(b.month));
  if (!(month >= 1 && month <= 12)) return res.status(400).json({ error: 'month harus 1-12' });
  const cfg = {
    wind_speed: clamp(b.wind_speed, 0, 300), rainfall: clamp(b.rainfall, 0, 1000),
    ffmc_sebelumnya: clamp(b.ffmc_sebelumnya, 0, 101), dmc_sebelumnya: clamp(b.dmc_sebelumnya, 0, 500),
    dc_sebelumnya: clamp(b.dc_sebelumnya, 0, 2000), latitude: clamp(b.latitude, -90, 90),
    month, updatedAt: new Date().toISOString()
  };
  fwiConfigs.set(req.params.id, cfg);
  try { saveFwiConfigs(); } catch (e) { console.error('Gagal menyimpan konfigurasi FWI:', e.message); }
  io.emit('fwi-config', { nodeId: req.params.id, ...cfg });
  res.json({ ok: true, nodeId: req.params.id, ...cfg });
});

// Proxy ke layanan Python agar file .pkl tidak dijalankan di Node.js
app.get('/api/fwi/health', async (_, res) => {
  try { const r = await callFwi('/health'); res.status(r.status).json(r.data); }
  catch { res.status(503).json({ status: 'unavailable', error: 'Layanan Python FWI tidak dapat dihubungi' }); }
});
app.post('/api/fwi/predict', async (req, res) => {
  try { const r = await callFwi('/predict', req.body || {}); res.status(r.status).json(r.data); }
  catch { res.status(503).json({ error: 'Layanan Python FWI tidak dapat dihubungi. Pastikan service FWI berjalan.' }); }
});

/* ===== Data lokasi & citra per node =====
 * NDVI/NDMI (numerik hasil pembacaan citra satelit) dan posisi node pada peta (persen 0-100).
 * Disimpan terpisah dari parameter FWI agar tidak ikut terkirim ke model .pkl. */
const siteConfigs = new Map(Object.entries((() => { try { return JSON.parse(readFileSync(config.siteConfigFile, 'utf8')); } catch { return {}; } })()));
function saveSiteConfigs() {
  mkdirSync(dirname(config.siteConfigFile), { recursive: true });
  writeFileSync(config.siteConfigFile, JSON.stringify(Object.fromEntries(siteConfigs), null, 2));
}
const SITE_FIELDS = { ndvi: [-1, 1], ndmi: [-1, 1], map_x: [0, 100], map_y: [0, 100] };

app.get('/api/site/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  res.json({ nodeId: req.params.id, ...(siteConfigs.get(req.params.id) || {}) });
});
// Pembaruan parsial: hanya kolom yang dikirim yang berubah; null menghapus nilai
app.post('/api/site/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const b = req.body || {}; const next = { ...(siteConfigs.get(req.params.id) || {}) };
  for (const [k, [lo, hi]] of Object.entries(SITE_FIELDS)) {
    if (!(k in b)) continue;
    if (b[k] === null || b[k] === '') { delete next[k]; continue; }
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < lo || v > hi) return res.status(400).json({ error: `${k} harus angka ${lo} sampai ${hi}` });
    next[k] = v;
  }
  next.updatedAt = new Date().toISOString();
  siteConfigs.set(req.params.id, next);
  try { saveSiteConfigs(); } catch (e) { console.error('Gagal menyimpan konfigurasi lokasi:', e.message); }
  io.emit('site-config', { nodeId: req.params.id, ...next });
  res.json({ ok: true, nodeId: req.params.id, ...next });
});

// Proxy ke layanan XGBoost (ml/xgboost). 503 bila model belum dilatih / layanan mati.
async function callXgb(path, body) {
  const response = await fetch(`${config.xgbServiceUrl}${path}`, body === undefined ? { signal: AbortSignal.timeout(5000) } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
  });
  return { status: response.status, ok: response.ok, data: await response.json() };
}
app.get('/api/risk/health', async (_, res) => {
  try { const r = await callXgb('/health'); res.status(r.status).json(r.data); }
  catch { res.status(503).json({ status: 'unavailable', model_loaded: false, error: 'Layanan XGBoost tidak dapat dihubungi' }); }
});
app.post('/api/risk/predict', async (req, res) => {
  try { const r = await callXgb('/predict', req.body || {}); res.status(r.status).json(r.data); }
  catch { res.status(503).json({ error: 'Layanan XGBoost tidak dapat dihubungi' }); }
});

const fwiRisk = (v) => v <= 1 ? 'RENDAH' : v <= 6 ? 'SEDANG' : v <= 13 ? 'TINGGI' : 'SANGAT TINGGI';

// Gabungan FWI + NDVI + NDMI -> 4 kelas risiko. Gagal/belum siap => tetap pakai kategori FWI.
async function withXgb(p, comps, nodeId) {
  const ndvi = p.ndvi, ndmi = p.ndmi;
  if (!Number.isFinite(ndvi) || !Number.isFinite(ndmi))
    return { xgbRisk: null, xgbProba: null, xgbError: 'Menunggu NDVI/NDMI dari proses pengolahan ML/citra.' };
  try {
    const r = await callXgb('/predict', { ...Object.fromEntries(['FFMC', 'DMC', 'DC', 'ISI', 'BUI', 'FWI'].map(k => [k, comps[k]])), NDVI: ndvi, NDMI: ndmi });
    if (!r.ok || !r.data.ok) return { xgbRisk: null, xgbProba: null, xgbError: r.data.detail || r.data.error || 'XGBoost gagal' };
    return { xgbRisk: r.data.risk, xgbProba: r.data.probabilities, xgbError: null };
  } catch { return { xgbRisk: null, xgbProba: null, xgbError: 'Layanan XGBoost tidak tersedia' }; }
}

const levelsOk = new Set(['RENDAH', 'SEDANG', 'TINGGI', 'SANGAT TINGGI']);

async function withFwi(p) {
  if (!p.sensorValid || !Number.isFinite(p.temperature) || !Number.isFinite(p.humidity)) return p;
  const cfg = fwiConfigs.get(p.nodeId);
  if (!cfg) return { ...p, fwiError: 'Parameter cuaca FWI node ini belum diisi' };
  const { updatedAt, ...params } = cfg;
  try {
    const r = await callFwi('/predict', { temperature: p.temperature, humidity: p.humidity, ...params });
    if (!r.ok || !r.data.ok) return { ...p, fwiError: r.data.detail || r.data.error || 'FWI gagal dihitung' };
    const xgb = await withXgb(p, r.data.components, p.nodeId);
    const useXgb = levelsOk.has(xgb.xgbRisk);
    const level = useXgb ? xgb.xgbRisk : fwiRisk(r.data.fwi);
    const fwi = {
      fwi: r.data.fwi, fwiCategory: r.data.category, fwiComponents: r.data.components,
      fwiSource: r.data.source, fwiUpdatedAt: new Date().toISOString(),
      ...xgb,
      hotspot: level, riskLevel: level, riskSource: useXgb ? 'XGBoost' : 'FWI', fwiError: null
    };
    lastFwi.set(p.nodeId, fwi);
    return { ...p, ...fwi };
  } catch { return { ...p, fwiError: 'Layanan FWI tidak tersedia' }; }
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
  s.emit('site-config-all', Object.fromEntries(siteConfigs));
  // Kirim kondisi terakhir agar dashboard yang baru dibuka tidak kosong
  getLastPayloads().forEach(p => s.emit('telemetry', { ...p, ...(lastFwi.get(p.nodeId) || {}) }));
  const g = getLastGateway(); if (g) s.emit('gateway-status', g);
});

startMqtt({
  onTelemetry: async (p) => io.emit('telemetry', p.loraConnected ? await withFwi(p) : { ...p, ...(lastFwi.get(p.nodeId) || {}) }),
  onAlert: (p) => io.emit('alert', p),
  onCmdAck: (a) => io.emit('cmd-ack', a),
  onGateway: (g) => io.emit('gateway-status', g),
  onStatus: (connected) => io.emit('system-status', { mqttConnected: connected })
});

httpServer.listen(config.port, () => console.log(`RIMBAWASPADA API berjalan di http://localhost:${config.port}`));
