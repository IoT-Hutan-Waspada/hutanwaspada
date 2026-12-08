import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { startMqtt, sendCommand, hasModel, getLastPayloads, getLastGateway } from './mqtt.js';

const app = express(); app.use(cors()); app.use(express.json());
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const nodeIds = new Set((process.env.NODE_IDS || 'NODE-01,NODE-02').split(',').map(s => s.trim()));
const physical = new Set((process.env.PHYSICAL_NODES || 'NODE-02').split(',').map(s => s.trim()));
const lastCmdAt = new Map();               // pembatas laju perintah
const simParams = new Map();               // nodeId -> parameter simulasi
const fwiConfigs = new Map();              // parameter cuaca non-DHT per node
const defaultFwiConfig = { wind_speed: 12, rainfall: 0, ffmc_sebelumnya: 85, dmc_sebelumnya: 20, dc_sebelumnya: 100, latitude: -7.25, month: new Date().getMonth() + 1 };

// Lindungi endpoint perintah dengan API key sederhana
const requireKey = (req, res, next) =>
  process.env.API_KEY && req.get('x-api-key') === process.env.API_KEY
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

// Bar meter simulasi (angin, arah, hujan, kelembapan tanah) — BUKAN data sensor
const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v) || 0));
app.post('/api/sim/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const b = req.body || {};
  const p = {
    windSpeed: clamp(b.windSpeed, 0, 30),       // m/s
    windDir: clamp(b.windDir, 0, 359),          // derajat (arah datang angin)
    rain: clamp(b.rain, 0, 100),                // mm/hari
    soilMoisture: clamp(b.soilMoisture, 0, 100),// %
    simulated: true,
    updatedAt: new Date().toISOString()
  };
  simParams.set(req.params.id, p);
  io.emit('sim-params', { nodeId: req.params.id, ...p });
  res.json(p);
});
app.get('/api/sim', (_, res) => res.json(Object.fromEntries(simParams)));

// Parameter FWI tambahan per node. Suhu dan RH selalu diambil dari telemetri DHT22.
app.get('/api/fwi/config/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  res.json({ nodeId: req.params.id, ...(fwiConfigs.get(req.params.id) || defaultFwiConfig) });
});
app.post('/api/fwi/config/:id', (req, res) => {
  if (!nodeIds.has(req.params.id)) return res.status(404).json({ error: 'node tidak dikenal' });
  const b = req.body || {};
  const config = {
    wind_speed: clamp(b.wind_speed, 0, 300), rainfall: clamp(b.rainfall, 0, 1000),
    ffmc_sebelumnya: clamp(b.ffmc_sebelumnya, 0, 101), dmc_sebelumnya: clamp(b.dmc_sebelumnya, 0, 500),
    dc_sebelumnya: clamp(b.dc_sebelumnya, 0, 2000), latitude: clamp(b.latitude, -90, 90),
    month: Math.min(12, Math.max(1, Math.round(Number(b.month) || defaultFwiConfig.month)))
  };
  fwiConfigs.set(req.params.id, config);
  io.emit('fwi-config', { nodeId: req.params.id, ...config });
  res.json({ ok: true, nodeId: req.params.id, ...config });
});


// Proxy perhitungan FWI ke layanan Python agar file .pkl tidak dijalankan di Node.js.
app.get('/api/fwi/health', async (_, res) => {
  try {
    const response = await fetch(`${process.env.FWI_SERVICE_URL || 'http://127.0.0.1:8001'}/health`);
    const data = await response.json();
    res.status(response.status).json(data);
  } catch { res.status(503).json({ status: 'unavailable', error: 'Layanan Python FWI tidak dapat dihubungi' }); }
});

app.post('/api/fwi/predict', async (req, res) => {
  try {
    const response = await fetch(`${process.env.FWI_SERVICE_URL || 'http://127.0.0.1:8001'}/predict`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body || {})
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch { res.status(503).json({ error: 'Layanan Python FWI tidak dapat dihubungi. Pastikan service FWI berjalan.' }); }
});

app.get('/health', (_, res) => res.json({ status: 'ok', service: 'rimbawaspada-api', mqtt: global.mqttConnected === true }));
app.get('/api/status', (_, res) => res.json({
  mqttConnected: global.mqttConnected === true,
  classifier: hasModel() ? 'ml' : 'rule',
  physicalNodes: [...physical]
}));

const withSim = (p) => ({ ...p, sim: simParams.get(p.nodeId) || null });

io.on('connection', (s) => {
  s.emit('system-status', { mqttConnected: global.mqttConnected === true });
  s.emit('sim-all', Object.fromEntries(simParams));
  // Kirim kondisi terakhir agar dashboard yang baru dibuka tidak kosong
  getLastPayloads().forEach(p => s.emit('telemetry', withSim(p)));
  const g = getLastGateway(); if (g) s.emit('gateway-status', g);
});

startMqtt({
  onTelemetry: async (p) => {
    let enriched = withSim(p);
    if (p.sensorValid && Number.isFinite(p.temperature) && Number.isFinite(p.humidity)) {
      const cfg = fwiConfigs.get(p.nodeId) || defaultFwiConfig;
      try {
        const r = await fetch(`${process.env.FWI_SERVICE_URL || 'http://127.0.0.1:8001'}/predict`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ temperature: p.temperature, humidity: p.humidity, ...cfg })
        });
        const fwi = await r.json();
        if (r.ok && fwi.ok) {
          const fwiRisk = fwi.fwi <= 1 ? 'RENDAH' : fwi.fwi <= 6 ? 'SEDANG' : fwi.fwi <= 13 ? 'TINGGI' : 'SANGAT TINGGI';
          enriched = { ...enriched, fwi: fwi.fwi, fwiCategory: fwi.category, fwiComponents: fwi.components, fwiSource: fwi.source, fwiUpdatedAt: new Date().toISOString(), hotspot: fwiRisk, riskLevel: fwiRisk, riskSource: 'FWI' };
        }
        else enriched = { ...enriched, fwiError: fwi.detail || fwi.error || 'FWI gagal dihitung' };
      } catch { enriched = { ...enriched, fwiError: 'Layanan FWI tidak tersedia' }; }
    }
    io.emit('telemetry', enriched);
  },
  onAlert: (p) => io.emit('alert', p),
  onCmdAck: (a) => io.emit('cmd-ack', a),
  onGateway: (g) => io.emit('gateway-status', g),
  onStatus: (connected) => io.emit('system-status', { mqttConnected: connected })
});

const port = Number(process.env.PORT || 4000);
httpServer.listen(port, () => console.log(`RIMBAWASPADA API berjalan di http://localhost:${port}`));
