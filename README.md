# FOREST GUARD — IoT Early Fire Detection System

Dashboard React + Three.js untuk monitoring dua node sensor, LoRa Gateway, MQTT, grafik, notifikasi, dan kontrol pompa otomatis.

## Persyaratan
- Node.js 20 atau lebih baru
- npm
- MQTT broker yang mendukung WebSocket untuk REAL-TIME MODE (contoh: Mosquitto/EMQX)
- MySQL belum diwajibkan pada starter ini; backend meneruskan data MQTT melalui Socket.IO. Penyimpanan historis dapat ditambahkan kemudian.

## Menjalankan DEMO MODE
```bash
cd frontend
npm install
npm run dev
```
Buka URL Vite yang tampil (biasanya http://localhost:5173). Demo mode aktif secara default dan menghasilkan data simulasi secara berkala.

## Menjalankan backend + MQTT
Terminal 1:
```bash
cd backend
cp .env.example .env
npm install
npm run dev
```
Terminal 2:
```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```
Atur `VITE_SOCKET_URL` dan `VITE_MQTT_WS_URL` sesuai alamat server/broker Anda. Pilih REAL-TIME MODE di dashboard.

## Format payload MQTT
Topik default: `forest/nodes/+/telemetry`

Contoh payload:
```json
{
  "nodeId": "NODE-01",
  "temperature": 34.2,
  "humidity": 48,
  "hotspot": "TINGGI",
  "loraConnected": true,
  "timestamp": "2026-12-07T10:00:00.000Z"
}
```
`nodeId` harus `NODE-01` atau `NODE-02`. Nilai `hotspot` harus `RENDAH`, `SEDANG`, `TINGGI`, atau `SANGAT TINGGI`.

Gateway meneruskan payload node melalui MQTT. Backend memvalidasi data dasar dan mengirim event `telemetry` ke browser melalui Socket.IO. Untuk browser yang terhubung langsung ke broker MQTT over WebSocket, isi `VITE_MQTT_WS_URL` dan `VITE_MQTT_TOPIC`.

## Integrasi DHT22 + LoRa SX1278 + ML (ESP32)
Alur: `ESP32 node (DHT22) → LoRa SX1278 → ESP32 gateway → MQTT → backend (klasifikasi ML) → Socket.IO → dashboard`.

- `firmware/node-esp32/` — baca DHT22, kirim paket `FG1,<nodeId>,<seq>,<suhu>,<RH>` lewat LoRa tiap 10 dtk. Ubah `NODE_ID` untuk node kedua.
- `firmware/gateway-esp32/` — terima LoRa, publish JSON ke `forest/nodes/<NODE-ID>/telemetry` (suhu, kelembapan, rssi, snr). Gateway **tidak** menentukan hotspot.
- `backend/src/classifier.js` — model ML (Random Forest) memberi level hotspot. Tanpa `backend/src/model.json`, backend otomatis memakai aturan suhu/kelembapan (fallback). Ada debounce (naik 2 pembacaan, turun 3) agar pompa tidak berkedip, batas pengaman mutlak (suhu ≥45 °C dan RH ≤30% → SANGAT TINGGI), dan penanda node OFFLINE bila tidak ada data >45 dtk.
- `ml/train.py` — latih dari CSV berlabel (`ml/data_template.csv`), ekspor ke `backend/src/model.json`:
  ```bash
  cd ml && pip install scikit-learn pandas numpy
  python train.py data_lapangan.csv ../backend/src/model.json
  ```
  Fitur: suhu, kelembapan, VPD, perubahan suhu (lihat `ml/features.md`). `ml/make_synthetic.py` hanya untuk uji pipeline (data sintetis, bukan data lapangan).
- Mode REAL-TIME harus lewat backend (Socket.IO). Jika browser subscribe MQTT langsung (`VITE_MQTT_WS_URL`), payload gateway belum punya hotspot dan akan diabaikan.
- Pengaturan radio (frekuensi 433 MHz, sync word 0xF3, SF9, BW 125 kHz) harus identik di node dan gateway; pastikan frekuensi sesuai regulasi dan modul SX1278 Anda.

## Logika pompa
- Risiko tertinggi RENDAH/SEDANG: OFF
- Risiko tertinggi TINGGI/SANGAT TINGGI: ON
- Mode manual hanya dapat meminta ON/OFF saat risiko aman. Pada risiko tinggi/darurat, aturan keselamatan otomatis mengambil alih dan pompa tetap ON.
- Ini adalah prototipe dashboard. Pengendalian pompa fisik membutuhkan aktuator/controller di sisi perangkat dan pengamanan listrik/hidraulik tersendiri. Jangan menghubungkan relay/pompa langsung tanpa rangkaian proteksi dan uji lapangan.

## Animasi pompa di 3D
Saat risiko keseluruhan TINGGI atau SANGAT TINGGI (atau pompa dinyalakan manual), scene 3D menampilkan stasiun pompa air: impeller berputar dan bergetar, aliran air bergerak di pipa menuju sprinkler di dekat tiap node, lalu semprotan air dan genangan basah muncul. Saat risiko turun, semprotan berhenti secara bertahap.

## Struktur
- `frontend/`: React, Vite, Tailwind, Three.js, Recharts, MQTT.js, Socket.IO client, Framer Motion.
- `backend/`: Express + MQTT subscriber + Socket.IO.
- `backend/src/mqtt.js`: konfigurasi dan subscriber MQTT.
- `frontend/src/components/ForestScene.jsx`: scene 3D interaktif.
- `frontend/src/App.jsx`: dashboard, demo generator, chart, notifikasi, pompa.

## Catatan
Data pada DEMO MODE adalah data buatan untuk pengujian UI, bukan hasil sensor sungguhan. REAL-TIME MODE hanya menampilkan data aktual jika broker, gateway, topik, dan format payload sudah dikonfigurasi dengan benar.
