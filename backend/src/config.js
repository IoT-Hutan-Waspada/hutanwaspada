// Satu-satunya tempat konfigurasi & kredensial dibaca.
// Nilai asli diisi di backend/.env (tidak ikut ter-commit, lihat .gitignore).
import 'dotenv/config';

const list = (v, def) => (v || def).split(',').map(s => s.trim()).filter(Boolean);

export const config = {
  port: Number(process.env.PORT || 4000),

  mqtt: {
    url: process.env.MQTT_URL,
    username: process.env.MQTT_USERNAME || undefined,
    password: process.env.MQTT_PASSWORD || undefined
  },

  nodeIds: list(process.env.NODE_IDS, 'NODE-01,NODE-02'),
  physicalNodes: list(process.env.PHYSICAL_NODES, 'NODE-02'),
  nodeOfflineMs: Number(process.env.NODE_OFFLINE_MS || 45000),
  apiKey: process.env.API_KEY || '',
  fwiServiceUrl: (process.env.FWI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, ''),
  fwiConfigFile: process.env.FWI_CONFIG_FILE || './data/fwi-config.json',
  // Layanan XGBoost (ml/xgboost/xgb_service.py) dan data lokasi/citra per node
  xgbServiceUrl: (process.env.XGB_SERVICE_URL || 'http://127.0.0.1:8002').replace(/\/$/, ''),
  siteConfigFile: process.env.SITE_CONFIG_FILE || './data/site-config.json'
};

// Gagal di awal dengan pesan jelas, bukan diam-diam konek ke broker yang salah
const missing = [];
if (!config.mqtt.url) missing.push('MQTT_URL');
if (!config.mqtt.username) missing.push('MQTT_USERNAME');
if (!config.mqtt.password) missing.push('MQTT_PASSWORD');
if (missing.length) {
  console.error(`Konfigurasi belum lengkap di backend/.env: ${missing.join(', ')}`);
  process.exit(1);
}
if (!config.apiKey) console.warn('API_KEY kosong: endpoint perintah ke node akan selalu menolak (401).');
