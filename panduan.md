# Panduan Penyesuaian Website Digital Twin — RIMBAWASPADA

Panduan ini menjelaskan perubahan yang perlu dilakukan pada repositori `IoT-Hutan-Waspada/hutanwaspada` (folder `backend/` dan `frontend/`) agar website digital twin sesuai dengan firmware terbaru:

- **Node 2 (STM32 + DHT22 + RFM95W)**: `rimbawaspada_node2_stm32.ino`
- **Gateway Node 3 (ESP32 + RFM95W + TFT + EMQX)**: `rimbawaspada_gateway_node3.ino`

---

## 0. Ringkasan perubahan

| Bagian | Kondisi sekarang di repo | Yang harus diubah |
|---|---|---|
| Topik MQTT | Hanya `forest/nodes/+/telemetry` | Tambah `alert`, `cmd`, `cmd/ack`, dan status gateway |
| Arah komunikasi | Satu arah (node → web) | Dua arah: web dapat mengirim perintah simulasi api ke node |
| Logika pompa | Pompa ON jika risiko TINGGI/SANGAT TINGGI | Pompa mengikuti **status perangkat** (`ledSprinkler`); risiko tinggi hanya **SIAGA** |
| Parameter lain | Tidak ada | Bar meter **simulasi** (angin, arah angin, hujan, kelembapan tanah) di backend |
| Status node | Hanya level hotspot (risiko) | Pisahkan **status kerawanan** (risiko/ML) dan **status kebakaran** (`fireState` dari node) |
| Arahan petugas | Tidak ada | Panel arahan dari paket `alert` |
| Node | `NODE-01` dan `NODE-02` dianggap fisik | `NODE-02` = node fisik STM32, `NODE-01` = node virtual (simulasi) |

Alasan pemisahan status mengikuti dokumen *Gambaran Teknologi RIMBAWASPADA* bagian 6–7: status risiko adalah prediksi, bukan bukti api, sehingga tidak boleh langsung menyalakan pompa.

### Arsitektur

```
                         ┌──────────── PUBLISH ────────────┐
[STM32 N2] ⇄ LoRa 922 ⇄ [Gateway N3 + TFT] ⇄ EMQX (8883) ⇄ [Backend Express] ⇄ Socket.IO ⇄ [Frontend React]
                         └─────────── SUBSCRIBE cmd ────────┘        │
                                                         REST /api/nodes/:id/cmd
                                                         REST /api/sim/:id (bar meter)
```

Browser **tidak** mengirim perintah langsung ke broker. Semua perintah lewat backend agar kredensial MQTT tidak berada di browser.

---

## 1. Kontrak data MQTT (acuan dari firmware)

### 1.1 Telemetri — `forest/nodes/NODE-02/telemetry`

Dikirim setiap ±15 detik.

```json
{
  "nodeId": "NODE-02",
  "seq": 24,
  "temperature": 29.4,
  "humidity": 71.2,
  "fireState": "NORMAL",
  "ledFire": false,
  "ledSprinkler": false,
  "hop": 1,
  "via": "NODE-02",
  "rssi": -45,
  "snr": 9.5,
  "gateway": "NODE-03",
  "timestamp": "2026-12-08T07:30:00Z"
}
```

Catatan:

- `temperature` dan `humidity` bernilai `null` jika DHT22 gagal dibaca. Paket **tetap harus diterima** karena status kebakaran tetap penting.
- `timestamp` bernilai string kosong jika NTP gateway belum sinkron; backend wajib mengisinya dengan waktu server.

### 1.2 Alert — `forest/nodes/NODE-02/alert`

Dikirim **segera** setiap kali status kebakaran berubah. Isinya sama dengan telemetri ditambah `arahan`.

```json
{
  "nodeId": "NODE-02",
  "fireState": "PEMADAMAN",
  "ledFire": true,
  "ledSprinkler": true,
  "arahan": "Mitigasi awal aktif (sprinkler). Tetap kerahkan petugas pemadam; sistem bukan pengganti petugas.",
  "...": "field lain sama dengan telemetri"
}
```

Nilai `fireState`:

| Nilai | Arti | LED api (PB10) | LED sprinkler (PB11) |
|---|---|---|---|
| `NORMAL` | Tidak ada indikasi api | mati | mati |
| `INDIKASI` | Perintah simulasi api diterima, menunggu validasi 10 detik | berkedip | mati |
| `TERKONFIRMASI` | Api terkonfirmasi, cek kesiapan pompa 3 detik | nyala | mati |
| `PEMADAMAN` | Sprinkler aktif | nyala | nyala |
| `PEMULIHAN` | Api padam, sprinkler tetap 30 detik | mati | nyala |

### 1.3 Perintah — `forest/nodes/NODE-02/cmd` (backend → gateway)

```json
{ "cmd": "fire" }
```

| `cmd` | Efek di node |
|---|---|
| `fire` | Simulasi hotspot: NORMAL → INDIKASI → (otomatis) TERKONFIRMASI → PEMADAMAN |
| `clear` | Api padam: INDIKASI → NORMAL (alarm palsu), atau TERKONFIRMASI/PEMADAMAN → PEMULIHAN → NORMAL |
| `reset` | Paksa NORMAL, semua LED mati seketika |

### 1.4 Hasil perintah — `forest/nodes/NODE-02/cmd/ack`

```json
{ "nodeId": "NODE-02", "cmd": "SIM_FIRE", "status": "delivered", "tries": 1, "timestamp": "..." }
```

`status` bernilai `delivered` (node membalas ACK) atau `failed` (tiga kali kirim tanpa ACK).

### 1.5 Status gateway — `forest/gateway/NODE-03/status` (retained)

```json
{ "status": "online" }
```

Bernilai `offline` secara otomatis (LWT) jika gateway terputus.

---

## 2. Perubahan backend (`backend/`)

### 2.1 `.env`

Gunakan **user EMQX terpisah** untuk backend (jangan memakai user `gateway`).

```env
PORT=4000
MQTT_URL=mqtts://f6c0d16f.ala.asia-southeast1.emqxsl.com:8883
MQTT_USERNAME=backend
MQTT_PASSWORD=isi_password_backend
NODE_IDS=NODE-01,NODE-02
PHYSICAL_NODES=NODE-02
NODE_OFFLINE_MS=45000
API_KEY=ganti_dengan_string_acak
UP_CONFIRM=2
DOWN_CONFIRM=3
```

Hak akses (ACL) di EMQX untuk user `backend`:

- subscribe: `forest/nodes/+/telemetry`, `forest/nodes/+/alert`, `forest/nodes/+/cmd/ack`, `forest/gateway/+/status`
- publish: `forest/nodes/+/cmd`

### 2.2 `src/mqtt.js` — langganan banyak topik dan pengiriman perintah

Ganti `startMqtt` agar menerima beberapa jenis pesan dan mengekspor fungsi pengirim perintah.

```js
import mqtt from 'mqtt';
import { classify, loadModel, hasModel } from './classifier.js';

const allowed = new Set((process.env.NODE_IDS || 'NODE-01,NODE-02').split(','));
const FIRE_STATES = ['NORMAL', 'INDIKASI', 'TERKONFIRMASI', 'PEMADAMAN', 'PEMULIHAN'];
const ARAHAN = {
  NORMAL: 'Kondisi normal. Lanjutkan pemantauan rutin.',
  INDIKASI: 'Indikasi api terdeteksi. Lakukan verifikasi lapangan dan siagakan regu patroli/Manggala Agni.',
  TERKONFIRMASI: 'Kebakaran terkonfirmasi. Segera laporkan ke BPBD dan Manggala Agni/Damkar setempat.',
  PEMADAMAN: 'Mitigasi awal aktif (sprinkler). Tetap kerahkan petugas pemadam; sistem bukan pengganti petugas.',
  PEMULIHAN: 'Api tidak lagi terdeteksi. Sprinkler pendinginan; lakukan pemeriksaan pascakejadian.'
};
const num = (v) => (v === null || v === undefined || v === '' ? null
  : Number.isFinite(Number(v)) ? Number(v) : null);

let client = null;

export function validate(data) {
  if (!data || !allowed.has(data.nodeId)) return null;
  const temperature = num(data.temperature);
  const humidity = num(data.humidity);
  const sensorValid = temperature !== null && humidity !== null &&
    temperature >= -40 && temperature <= 80 && humidity >= 0 && humidity <= 100;
  const fireState = FIRE_STATES.includes(data.fireState) ? data.fireState : 'NORMAL';
  return {
    nodeId: data.nodeId,
    temperature: sensorValid ? temperature : null,
    humidity: sensorValid ? humidity : null,
    sensorValid,
    fireState,
    ledFire: !!data.ledFire,
    ledSprinkler: !!data.ledSprinkler,
    hop: num(data.hop), via: data.via || null,
    rssi: num(data.rssi), snr: num(data.snr), seq: num(data.seq),
    gateway: data.gateway || null,
    arahan: data.arahan || ARAHAN[fireState],
    timestamp: data.timestamp || new Date().toISOString()
  };
}

export function sendCommand(nodeId, cmd) {
  if (!client?.connected) throw new Error('MQTT belum terhubung');
  client.publish(`forest/nodes/${nodeId}/cmd`, JSON.stringify({ cmd }), { qos: 1 });
}

export function startMqtt({ onTelemetry, onAlert, onCmdAck, onGateway }) {
  loadModel();
  client = mqtt.connect(process.env.MQTT_URL, {
    username: process.env.MQTT_USERNAME,
    password: process.env.MQTT_PASSWORD,
    clientId: 'rw-backend-' + Math.random().toString(16).slice(2, 8),
    reconnectPeriod: 3000
  });

  client.on('connect', () => {
    global.mqttConnected = true;
    client.subscribe([
      'forest/nodes/+/telemetry',
      'forest/nodes/+/alert',
      'forest/nodes/+/cmd/ack',
      'forest/gateway/+/status'
    ], { qos: 1 });
  });
  client.on('close', () => { global.mqttConnected = false; });

  client.on('message', (topic, buf) => {
    let data;
    try { data = JSON.parse(buf.toString()); } catch { return; }
    const p = topic.split('/');            // forest/nodes/NODE-02/telemetry

    if (p[1] === 'gateway') return onGateway({ id: p[2], ...data });
    if (p[3] === 'cmd' && p[4] === 'ack') return onCmdAck(data);   // forest/nodes/ID/cmd/ack

    const v = validate(data);
    if (!v) return;
    // Klasifikasi risiko hanya jika data sensor valid
    const risk = v.sensorValid ? classify(v.nodeId, v.temperature, v.humidity) : {};
    const payload = { ...v, ...risk, loraConnected: true };

    if (p[3] === 'alert') onAlert(payload);
    onTelemetry(payload);                  // alert juga memperbarui kartu node
  });
  return client;
}

export { hasModel };
```

Pertahankan juga logika penanda **OFFLINE** (>45 detik tanpa data) dari kode lama, tetapi kirim `fireState` terakhir dengan tanda `stale: true`. Jangan mengubahnya menjadi `NORMAL`, karena status lapangan tidak diketahui.

### 2.3 `src/server.js` — endpoint perintah, parameter simulasi, dan event Socket.IO

```js
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { startMqtt, sendCommand, hasModel } from './mqtt.js';

const app = express(); app.use(cors()); app.use(express.json());
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const physical = new Set((process.env.PHYSICAL_NODES || 'NODE-02').split(','));
const lastCmdAt = new Map();               // pembatas laju perintah
const simParams = new Map();               // nodeId -> parameter simulasi

// Lindungi endpoint perintah dengan API key sederhana
const requireKey = (req, res, next) =>
  req.get('x-api-key') === process.env.API_KEY ? next() : res.status(401).json({ error: 'unauthorized' });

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

// Bar meter simulasi (angin, arah, hujan, kelembapan tanah)
const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v) || 0));
app.post('/api/sim/:id', (req, res) => {
  const b = req.body || {};
  const p = {
    windSpeed: clamp(b.windSpeed, 0, 30),       // m/s
    windDir: clamp(b.windDir, 0, 359),          // derajat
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

app.get('/health', (_, res) => res.json({ status: 'ok', mqtt: global.mqttConnected === true }));
app.get('/api/status', (_, res) => res.json({ mqttConnected: global.mqttConnected === true, classifier: hasModel() ? 'ml' : 'rule' }));

io.on('connection', (s) => {
  s.emit('system-status', { mqttConnected: global.mqttConnected === true });
  s.emit('sim-all', Object.fromEntries(simParams));
});

startMqtt({
  onTelemetry: (p) => io.emit('telemetry', { ...p, sim: simParams.get(p.nodeId) || null }),
  onAlert: (p) => io.emit('alert', p),
  onCmdAck: (a) => io.emit('cmd-ack', a),
  onGateway: (g) => io.emit('gateway-status', g)
});

httpServer.listen(Number(process.env.PORT || 4000), () => console.log('RIMBAWASPADA API siap'));
```

### 2.4 `src/classifier.js`

Tidak wajib diubah. Hal yang perlu diperhatikan:

1. Keluaran `hotspot` sekarang dimaknai sebagai **tingkat kerawanan** (risiko), bukan status api. Disarankan menambah alias `riskLevel` agar tidak tertukar dengan `fireState`.
2. Parameter simulasi (angin, hujan, kelembapan tanah) **jangan** dipakai untuk melatih model ML. Model saat ini hanya memakai suhu, RH, VPD, dan perubahan suhu (`ml/features.md`).
3. Jika nanti menghitung FWI, nilai angin dan hujan dari bar meter harus ditandai sebagai simulasi pada dashboard maupun basis data.

---

## 3. Perubahan frontend (`frontend/`)

### 3.1 `.env`

```env
VITE_SOCKET_URL=http://localhost:4000
VITE_API_URL=http://localhost:4000
VITE_API_KEY=ganti_dengan_string_acak
VITE_PHYSICAL_NODES=NODE-02
```

Hapus penggunaan `VITE_MQTT_WS_URL` untuk mode REAL-TIME karena browser tidak lagi terhubung langsung ke broker.

> Catatan keamanan: `VITE_API_KEY` tetap terlihat di browser. Ini cukup untuk demo lokal, tetapi untuk publikasi daring gunakan login sederhana di backend.

### 3.2 `src/App.jsx` — status, pompa, dan perintah

**a. Perluas data awal node**

```js
const FIRE_STATES = ['NORMAL','INDIKASI','TERKONFIRMASI','PEMADAMAN','PEMULIHAN'];
const fireColors = { NORMAL:'#48d597', INDIKASI:'#e7c64b', TERKONFIRMASI:'#f39b45', PEMADAMAN:'#ff4e4e', PEMULIHAN:'#4fc3f7' };
const physical = (import.meta.env.VITE_PHYSICAL_NODES || 'NODE-02').split(',');

const baseNode = (id, t, h) => ({
  nodeId: id, temperature: t, humidity: h, hotspot: 'RENDAH', sensorValid: true,
  fireState: 'NORMAL', ledFire: false, ledSprinkler: false,
  rssi: null, snr: null, hop: null, via: null,
  loraConnected: true, virtual: !physical.includes(id),
  sim: { windSpeed: 2, windDir: 90, rain: 0, soilMoisture: 40, simulated: true },
  arahan: 'Kondisi normal. Lanjutkan pemantauan rutin.',
  timestamp: new Date().toISOString()
});
const initial = [baseNode('NODE-01', 29.4, 72), baseNode('NODE-02', 32.1, 61)];
```

**b. Ganti logika pompa** (baris `autoPump` dan `pump` yang lama)

```js
// LAMA (hapus):
// const autoPump = ['TINGGI','SANGAT TINGGI'].includes(overall), pump = autoPump || (manual && manualPump);

// BARU: pompa mengikuti perangkat, risiko tinggi hanya siaga
const pump    = nodes.some(n => n.ledSprinkler);
const siaga   = ['TINGGI','SANGAT TINGGI'].includes(overall);
const fireNow = nodes.find(n => ['INDIKASI','TERKONFIRMASI','PEMADAMAN'].includes(n.fireState));
```

Ubah juga teks yang terkait:

- Kartu metrik **Status pompa air**: `sub={pump ? 'Aktif — kebakaran terkonfirmasi' : siaga ? 'SIAGA — risiko tinggi, pompa standby' : 'Standby'}`
- Panel **Kontrol pompa air**: hapus tombol *Pompa ON/OFF manual*, karena firmware tidak menerima perintah pompa langsung. Ganti dengan **Panel Simulasi Kebakaran** (poin c).
- Detail node, baris *Pompa sistem*: tampilkan `selectedNode.ledSprinkler ? 'ON' : 'OFF'`, jangan berdasarkan `overall`.

**c. Panel Simulasi Kebakaran** (pengganti kontrol pompa manual)

```jsx
const [cmdStatus, setCmdStatus] = useState({});   // nodeId -> {cmd, status}

async function sendCmd(nodeId, cmd) {
  if (cmd !== 'clear' && !window.confirm(`Kirim perintah ${cmd.toUpperCase()} ke ${nodeId}?`)) return;
  if (mode === 'DEMO') return demoCommand(nodeId, cmd);          // lihat poin g
  setCmdStatus(s => ({ ...s, [nodeId]: { cmd, status: 'mengirim...' } }));
  const r = await fetch(`${import.meta.env.VITE_API_URL}/api/nodes/${nodeId}/cmd`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': import.meta.env.VITE_API_KEY },
    body: JSON.stringify({ cmd })
  });
  if (!r.ok) setCmdStatus(s => ({ ...s, [nodeId]: { cmd, status: 'ditolak backend' } }));
}

function FireSimPanel({ node }) {
  const st = cmdStatus[node.nodeId];
  return <div className="panel p-5">
    <div className="font-semibold">Simulasi kebakaran — {node.nodeId}</div>
    <div className="mt-2 text-2xl font-black" style={{ color: fireColors[node.fireState] }}>{node.fireState}</div>
    <div className="mt-1 text-[11px] muted">
      LED api: {node.ledFire ? 'NYALA' : 'mati'} · Sprinkler: {node.ledSprinkler ? 'NYALA' : 'mati'}
    </div>
    <div className="mt-4 grid grid-cols-3 gap-2">
      <button onClick={() => sendCmd(node.nodeId, 'fire')}  className="rounded-lg bg-red-500/20 py-2 text-xs text-red-200">🔥 Simulasikan api</button>
      <button onClick={() => sendCmd(node.nodeId, 'clear')} className="rounded-lg bg-sky-500/20 py-2 text-xs text-sky-200">Api padam</button>
      <button onClick={() => sendCmd(node.nodeId, 'reset')} className="rounded-lg bg-white/5 py-2 text-xs">Reset</button>
    </div>
    {st && <div className="mt-3 text-[11px] muted">Perintah {st.cmd}: {st.status}</div>}
  </div>;
}
```

**d. Tambah listener Socket.IO** di `useEffect` mode REAL-TIME

```js
socket.on('telemetry', applyTelemetry);
socket.on('alert', (a) => {
  applyTelemetry(a);
  addEvent(a.fireState === 'NORMAL' ? 'info' : 'danger', `[${a.nodeId}] ${a.fireState} — ${a.arahan}`);
});
socket.on('cmd-ack', (a) => {
  setCmdStatus(s => ({ ...s, [a.nodeId]: { cmd: a.cmd, status: a.status === 'delivered' ? 'diterima node ✓' : 'GAGAL (tidak ada ACK)' } }));
  addEvent(a.status === 'delivered' ? 'info' : 'warning', `Perintah ${a.cmd} ke ${a.nodeId}: ${a.status}`);
});
socket.on('gateway-status', (g) => setGateway(g.status === 'online'));
socket.on('sim-params', (p) => setNodes(o => o.map(n => n.nodeId === p.nodeId ? { ...n, sim: p } : n)));
```

Perbaiki juga `applyTelemetry`: saat ini paket ditolak jika `hotspot` tidak ada. Ubah menjadi:

```js
const applyTelemetry = (incoming) => {
  setNodes(old => old.map(n => n.nodeId !== incoming.nodeId ? n : {
    ...n, ...incoming,
    // Pertahankan nilai lama bila sensor tidak valid
    temperature: incoming.sensorValid === false ? n.temperature : incoming.temperature ?? n.temperature,
    humidity:    incoming.sensorValid === false ? n.humidity    : incoming.humidity ?? n.humidity,
    hotspot: levels.includes(incoming.hotspot) ? incoming.hotspot : n.hotspot,
    timestamp: incoming.timestamp || new Date().toISOString()
  }));
};
```

**e. Panel Arahan Petugas** (bedakan dari peringatan risiko)

Tampilkan di atas scene 3D jika ada node dengan `fireState` selain `NORMAL`:

```jsx
{fireNow && <section className="mb-5 rounded-xl border p-4"
  style={{ borderColor: fireColors[fireNow.fireState], background: fireColors[fireNow.fireState] + '18' }}>
  <div className="smallcaps">ALARM KEBAKARAN · {fireNow.nodeId}</div>
  <div className="text-xl font-black" style={{ color: fireColors[fireNow.fireState] }}>{fireNow.fireState}</div>
  <p className="mt-1 text-sm">{fireNow.arahan}</p>
</section>}
{!fireNow && siaga && <section className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
  <div className="smallcaps">PERINGATAN RISIKO (bukan alarm api)</div>
  <p className="mt-1 text-sm">Risiko {overall}: siagakan perangkat dan tingkatkan patroli. Pompa tetap standby.</p>
</section>}
```

**f. Bar meter parameter simulasi**

Letakkan komponen ini **di dalam** fungsi `App` (atau kirim `mode` dan `setNodes` sebagai prop), karena memakai state milik `App`. Tambahkan juga `useRef` pada import React di baris pertama.

```jsx
function SimSliders({ node }) {
  const [p, setP] = useState(node.sim);
  useEffect(() => setP(node.sim), [node.sim]);
  const push = useMemo(() => debounce((v) => {
    if (mode === 'DEMO') return setNodes(o => o.map(n => n.nodeId === node.nodeId ? { ...n, sim: v } : n));
    fetch(`${import.meta.env.VITE_API_URL}/api/sim/${node.nodeId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v)
    });
  }, 400), [node.nodeId, mode]);
  const row = (key, label, min, max, unit) => <label className="block py-1.5 text-xs">
    <div className="flex justify-between"><span>{label}</span><b>{p[key]} {unit}</b></div>
    <input type="range" min={min} max={max} value={p[key]} className="w-full"
      onChange={e => { const v = { ...p, [key]: +e.target.value }; setP(v); push(v); }} />
  </label>;
  return <div className="panel p-5">
    <div className="mb-2 flex items-center justify-between">
      <span className="font-semibold">Parameter lingkungan — {node.nodeId}</span>
      <span className="pill bg-amber-500/15 text-amber-200">SIMULASI</span>
    </div>
    {row('windSpeed', 'Kecepatan angin', 0, 30, 'm/s')}
    {row('windDir', 'Arah angin', 0, 359, '°')}
    {row('rain', 'Curah hujan', 0, 100, 'mm/hari')}
    {row('soilMoisture', 'Kelembapan tanah', 0, 100, '%')}
    <p className="mt-2 text-[10px] muted">Suhu dan kelembapan udara berasal dari DHT22 (data nyata). Parameter di atas adalah nilai simulasi.</p>
  </div>;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
```

**g. Mode DEMO meniru firmware**

Agar demo konsisten dengan perangkat asli, buat state machine lokal dengan waktu yang **sama persis** dengan firmware (validasi 10 s, cek pompa 3 s, hysteresis 30 s):

```js
const timers = useRef({});
function demoSet(id, patch) { setNodes(o => o.map(n => n.nodeId === id ? { ...n, ...patch } : n)); }
function demoCommand(id, cmd) {
  clearTimeout(timers.current[id]);
  const go = (st, led, spr, ms, next) => {
    demoSet(id, { fireState: st, ledFire: led, ledSprinkler: spr });
    addEvent(st === 'NORMAL' ? 'info' : 'danger', `[${id}] ${st} (demo)`);
    if (next) timers.current[id] = setTimeout(next, ms);
  };
  if (cmd === 'fire')  go('INDIKASI', true, false, 10000, () => go('TERKONFIRMASI', true, false, 3000, () => go('PEMADAMAN', true, true)));
  if (cmd === 'clear') go('PEMULIHAN', false, true, 30000, () => go('NORMAL', false, false));
  if (cmd === 'reset') go('NORMAL', false, false);
}
```

Hapus juga baris pada generator demo yang mengacak `hotspot` (`if(Math.random()<.12)...`), karena membuat risiko melompat tanpa alasan.

**h. Kartu node dan detail node**

Tambahkan pada `NodeCard` dan panel detail:

- Lencana **FISIK** atau **VIRTUAL** (`node.virtual`).
- `fireState` dengan warna `fireColors`, terpisah dari lencana risiko `hotspot`.
- RSSI, SNR, `hop`, dan `via` (jalur multi-hop).
- Suhu/RH ditampilkan "—" dan diberi keterangan *sensor gagal* jika `sensorValid === false`.
- Jika `loraConnected === false`: tampilkan **OFFLINE — status lapangan tidak diketahui**, bukan "aman".

### 3.3 `src/components/ForestScene.jsx`

Perubahan yang disarankan:

1. **Sprinkler per zona**: animasi semprotan di dekat node hanya aktif jika `node.ledSprinkler === true` (bukan berdasarkan `level` keseluruhan). Ganti prop `pump` menjadi daftar `nodes` dan cek per node.
2. **Efek api**: tampilkan `Sparkles` atau partikel api merah jika `fireState` bernilai `TERKONFIRMASI` atau `PEMADAMAN`. Untuk `INDIKASI`, buat bola sensor berkedip kuning.
3. **Warna bola sensor**: tetap mengikuti risiko (`hotspot`), sedangkan cincin luar mengikuti `fireState`, agar risiko dan api tidak tertukar.
4. **Panah angin**: panah di atas node mengikuti `sim.windDir` dan panjangnya mengikuti `sim.windSpeed`, diberi label *simulasi*.
5. **Garis LoRa**: garis dari node ke gateway, dengan warna sesuai RSSI (hijau > −90 dBm, kuning −90 s.d. −110, merah < −110). Jika `hop > 1`, gambar garis melalui node `via`.

---

## 4. Urutan pengerjaan yang disarankan

1. Buat user `backend` dan atur ACL di EMQX.
2. Ubah `backend/src/mqtt.js` dan `server.js`, lalu uji dengan `curl`:
   ```bash
   curl -X POST http://localhost:4000/api/nodes/NODE-02/cmd \
     -H "Content-Type: application/json" -H "x-api-key: <API_KEY>" \
     -d '{"cmd":"fire"}'
   ```
   LED PB10 di STM32 harus mulai berkedip.
3. Ubah `App.jsx`: logika pompa, panel simulasi kebakaran, listener Socket.IO.
4. Tambahkan panel arahan dan bar meter simulasi.
5. Sesuaikan `ForestScene.jsx`.
6. Samakan mode DEMO dengan state machine firmware.

---

## 5. Daftar uji ujung ke ujung

| No | Langkah | Hasil yang diharapkan |
|---|---|---|
| 1 | Nyalakan STM32 dan gateway | TFT gateway menampilkan `NODE-02 NORMAL`, dashboard menerima telemetri tiap ±15 s |
| 2 | Klik **Simulasikan api** | Status perintah "diterima node ✓"; PB10 berkedip; banner dashboard `INDIKASI` + arahan verifikasi |
| 3 | Tunggu 10 s | `TERKONFIRMASI`; PB10 menyala tetap; alarm kebakaran di dashboard |
| 4 | Tunggu 3 s | `PEMADAMAN`; PB11 menyala; animasi sprinkler di zona NODE-02 |
| 5 | Klik **Api padam** | `PEMULIHAN`; PB10 mati, PB11 tetap menyala 30 s, lalu `NORMAL` |
| 6 | Klik **Simulasikan api**, lalu **Api padam** sebelum 10 s | Kembali `NORMAL` (alarm palsu dibatalkan), pompa tidak pernah menyala |
| 7 | Cabut daya STM32 | Setelah 45 s: node `OFFLINE`, TFT abu-abu, dashboard tidak menyatakan aman |
| 8 | Matikan WiFi gateway sebentar | Data tersimpan di antrean (TFT `Q:n`), lalu terkirim saat koneksi pulih |
| 9 | Geser bar meter angin | Panah angin di scene 3D berubah; label SIMULASI tampil |
| 10 | Risiko ML naik ke TINGGI tanpa perintah api | Banner **PERINGATAN RISIKO**; pompa tetap standby |

---

## 6. Catatan penting

- **Keamanan kredensial**: tambahkan `firmware/**/secrets.h` dan `.env` ke `.gitignore` sebelum *commit*. Repositori ini publik. Ganti password EMQX yang sempat dibagikan setelah demo.
- **Kejujuran data**: tandai setiap nilai simulasi pada antarmuka dan basis data. Jangan mencampur data simulasi dengan data lapangan untuk melatih model.
- **Batas sistem**: sprinkler adalah mitigasi awal pada zona terbatas, bukan pengganti petugas pemadam. Teks arahan di dashboard sebaiknya selalu menyertakan instruksi melapor ke pihak berwenang.
- **Konsistensi waktu**: jika durasi validasi atau hysteresis diubah di firmware (`VALIDASI_MS`, `CEK_POMPA_MS`, `HYSTERESIS_MS`), ubah juga nilai yang sama di mode DEMO.
