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
  onTelemetry: (p) => io.emit('telemetry', withSim(p)),
  onAlert: (p) => io.emit('alert', p),
  onCmdAck: (a) => io.emit('cmd-ack', a),
  onGateway: (g) => io.emit('gateway-status', g),
  onStatus: (connected) => io.emit('system-status', { mqttConnected: connected })
});

const port = Number(process.env.PORT || 4000);
httpServer.listen(port, () => console.log(`RIMBAWASPADA API berjalan di http://localhost:${port}`));
