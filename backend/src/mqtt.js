import mqtt from 'mqtt';
import { classify, loadModel, hasModel } from './classifier.js';
import { config } from './config.js';

const allowed = new Set(config.nodeIds);
const OFFLINE_MS = config.nodeOfflineMs;
const FIRE_STATES = ['NORMAL', 'INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN', 'PEMULIHAN'];
export const ARAHAN = {
  NORMAL: 'Kondisi normal. Lanjutkan pemantauan rutin.',
  INDIKASI: 'Indikasi api terdeteksi. Lakukan verifikasi lapangan dan siagakan regu patroli/Manggala Agni.',
  TERKONFIRMASI: 'Kebakaran terkonfirmasi. Segera laporkan ke BPBD dan Manggala Agni/Damkar setempat.',
  PEMADAMAN: 'Mitigasi awal aktif (sprinkler). Tetap kerahkan petugas pemadam; sistem bukan pengganti petugas.',
  PEMULIHAN: 'Api tidak lagi terdeteksi. Sprinkler pendinginan; lakukan pemeriksaan pascakejadian.'
};
const num = (v) => (v === null || v === undefined || v === '' ? null
  : Number.isFinite(Number(v)) ? Number(v) : null);

let client = null;
const lastSeen = new Map();
const lastPayload = new Map();
let lastGateway = null;

export const getLastPayloads = () => [...lastPayload.values()];
export const getLastGateway = () => lastGateway;

export function validate(data) {
  if (!data || !allowed.has(data.nodeId)) return null;
  const temperature = num(data.temperature);
  const humidity = num(data.humidity);
  // DHT22: -40..80 °C, 0..100 %RH. Paket tetap diterima walau sensor gagal.
  const sensorValid = temperature !== null && humidity !== null &&
    temperature >= -40 && temperature <= 80 && humidity >= 0 && humidity <= 100;
  const fireState = FIRE_STATES.includes(data.fireState) ? data.fireState : 'NORMAL';
  return {
    nodeId: data.nodeId,
    temperature: sensorValid ? temperature : null,
    humidity: sensorValid ? humidity : null,
    sensorValid,
    ndvi: num(data.ndvi), ndmi: num(data.ndmi),
    fireState,
    ledFire: !!data.ledFire,
    ledSprinkler: !!data.ledSprinkler,
    hop: num(data.hop), via: data.via || null,
    rssi: num(data.rssi), snr: num(data.snr), seq: num(data.seq),
    gateway: data.gateway || null,
    arahan: data.arahan || ARAHAN[fireState],
    // NTP gateway belum sinkron -> timestamp kosong -> pakai waktu server
    timestamp: data.timestamp || new Date().toISOString()
  };
}

export function sendCommand(nodeId, cmd) {
  if (!client?.connected) throw new Error('MQTT belum terhubung');
  client.publish(`forest/nodes/${nodeId}/cmd`, JSON.stringify({ cmd }), { qos: 1 });
}

export function startMqtt({ onTelemetry, onAlert, onCmdAck, onGateway, onStatus }) {
  loadModel();
  const topics = [
    'forest/nodes/+/telemetry',
    'forest/nodes/+/alert',
    'forest/nodes/+/cmd/ack',
    'forest/gateway/+/status'
  ];

  console.log('MQTT broker:', config.mqtt.url, '· user:', config.mqtt.username);
  client = mqtt.connect(config.mqtt.url, {
    username: config.mqtt.username,
    password: config.mqtt.password,
    clientId: 'rw-backend-' + Math.random().toString(16).slice(2, 8),
    reconnectPeriod: 3000,
    connectTimeout: 30000
  });

  client.on('connect', () => {
    global.mqttConnected = true;
    onStatus?.(true);
    client.subscribe(topics, { qos: 1 }, (err) => {
      if (err) console.error('MQTT subscribe error:', err.message);
      else console.log('MQTT subscribed:', topics.join(', '));
    });
  });
  client.on('reconnect', () => console.log('MQTT reconnecting...'));
  client.on('close', () => {
    if (global.mqttConnected) onStatus?.(false);
    global.mqttConnected = false;
  });
  client.on('error', (err) => console.error('MQTT error:', err.message));

  client.on('message', (topic, buf) => {
    let data;
    try { data = JSON.parse(buf.toString()); } catch { return; }
    const p = topic.split('/');            // forest/nodes/NODE-02/telemetry

    if (p[1] === 'gateway') {
      lastGateway = { id: p[2], ...data };
      return onGateway(lastGateway);
    }
    if (p[3] === 'cmd' && p[4] === 'ack') {  // forest/nodes/ID/cmd/ack
      return onCmdAck({ nodeId: p[2], ...data });
    }

    const v = validate(data);
    if (!v) return;
    // Klasifikasi risiko hanya jika data sensor valid
    const risk = v.sensorValid ? classify(v.nodeId, v.temperature, v.humidity) : {};
    const payload = { ...v, ...risk, loraConnected: true, stale: false };

    lastSeen.set(v.nodeId, Date.now());
    lastPayload.set(v.nodeId, payload);

    if (p[3] === 'alert') onAlert(payload);
    onTelemetry(payload);                  // alert juga memperbarui kartu node
  });

  // Tandai node OFFLINE jika tidak ada data. fireState terakhir dipertahankan
  // dengan stale: true — status lapangan tidak diketahui, bukan NORMAL.
  setInterval(() => {
    for (const [id, t] of lastSeen) {
      if (Date.now() - t <= OFFLINE_MS) continue;
      const p = lastPayload.get(id);
      if (p?.loraConnected) {
        const off = { ...p, loraConnected: false, stale: true };
        lastPayload.set(id, off);
        onTelemetry(off);
      }
    }
  }, 5000);

  return client;
}

export { hasModel };
