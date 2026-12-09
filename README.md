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

- `firmware/rimbawaspada_node2_stm32/` — **NODE-02 (fisik)**: STM32F103 + DHT22 + RFM95W 922 MHz, protokol LoRa v2 (biner, header `KH`), simulasi kebakaran dengan LED PB10 (api) dan PB11 (sprinkler).
- `firmware/rimbawaspada_gateway_node3/` — gateway ESP32 + RFM95W + TFT ILI9341. Menerbitkan `telemetry`, `alert`, `cmd/ack`, dan status gateway ke EMQX, serta menerima perintah `fire|clear|reset` dari backend. Salin `secrets.h.example` menjadi `secrets.h` dan isi kredensial (file ini tidak boleh di-commit).
- `firmware/legacy-433mhz/` — firmware lama (433 MHz, SX1278, paket ASCII `FG1,...`). **Tidak kompatibel** dengan firmware v2 dan dengan backend saat ini; disimpan hanya sebagai arsip.
- `backend/src/classifier.js` — model ML (Random Forest) memberi level hotspot. Tanpa `backend/src/model.json`, backend otomatis memakai aturan suhu/kelembapan (fallback). Ada debounce (naik 2 pembacaan, turun 3) agar pompa tidak berkedip, batas pengaman mutlak (suhu ≥45 °C dan RH ≤30% → SANGAT TINGGI), dan penanda node OFFLINE bila tidak ada data >45 dtk.
- `ml/train.py` — latih dari CSV berlabel (`ml/data_template.csv`), ekspor ke `backend/src/model.json`:
  ```bash
  cd ml && pip install scikit-learn pandas numpy
  python train.py data_lapangan.csv ../backend/src/model.json
  ```
  Fitur: suhu, kelembapan, VPD, perubahan suhu (lihat `ml/features.md`). `ml/make_synthetic.py` hanya untuk uji pipeline (data sintetis, bukan data lapangan).
- Mode REAL-TIME harus lewat backend (Socket.IO). Jika browser subscribe MQTT langsung (`VITE_MQTT_WS_URL`), payload gateway belum punya hotspot dan akan diabaikan.
- Pengaturan radio firmware v2 (922 MHz, sync word 0x2A, SF9, BW 125 kHz, CR 4/5) harus identik di node dan gateway; pita 920–923 MHz adalah alokasi LPWA Indonesia.

## Logika pompa
- Pompa/sprinkler **mengikuti status perangkat** (`ledSprinkler` dari node), bukan risiko ML/FWI.
- Risiko TINGGI/SANGAT TINGGI hanya menampilkan **PERINGATAN RISIKO / SIAGA**; pompa tetap standby.
- Sprinkler menyala hanya setelah alur `INDIKASI (10 s) → TERKONFIRMASI (3 s) → PEMADAMAN`. Perintah `fire`, `clear`, `reset` dikirim dari panel *Simulasi Kebakaran* ke node fisik lewat backend → EMQX → gateway → LoRa.
- Ini adalah prototipe. Pengendalian pompa fisik membutuhkan aktuator/controller dan pengamanan listrik/hidraulik tersendiri.

## Animasi pompa di 3D
Saat `ledSprinkler` suatu node menyala (status PEMADAMAN/PEMULIHAN), scene 3D menampilkan aliran air dan semprotan di zona node tersebut. Cincin node mengikuti `fireState`, sedangkan warna bola mengikuti risiko.

## Struktur
- `frontend/`: React, Vite, Tailwind, Three.js, Recharts, MQTT.js, Socket.IO client, Framer Motion.
- `backend/`: Express + MQTT subscriber + Socket.IO.
- `backend/src/mqtt.js`: konfigurasi dan subscriber MQTT.
- `frontend/src/components/ForestScene.jsx`: scene 3D interaktif.
- `frontend/src/App.jsx`: dashboard, demo generator, chart, notifikasi, pompa.

## Catatan
Data pada DEMO MODE adalah data buatan untuk pengujian UI, bukan hasil sensor sungguhan. REAL-TIME MODE hanya menampilkan data aktual jika broker, gateway, topik, dan format payload sudah dikonfigurasi dengan benar.


## Simulasi Fire Weather Index (FWI)

Proyek menyertakan `ml/fwi_model.pkl` dan halaman **Simulasi FWI**. Halaman ini menerima sembilan input manual, mengirimkannya ke Express (`POST /api/fwi/predict`), lalu Express meneruskan permintaan ke layanan Python FastAPI yang memuat fungsi dari file pickle. Output menampilkan FFMC, DMC, DC, ISI, BUI, dan FWI.

### Menjalankan layanan FWI

Buka terminal terpisah:

```bash
cd ml
py -3.13 -m venv .venv   # WAJIB Python 3.13 (lihat catatan di bawah)
# Windows PowerShell: .venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn fwi_service:app --host 127.0.0.1 --port 8001
```

Pastikan layanan menunjukkan `model_loaded: true` di `http://127.0.0.1:8001/health`. Jalankan backend dan frontend seperti biasa. Endpoint Express menggunakan `FWI_SERVICE_URL=http://127.0.0.1:8001`.

**Versi Python:** `fwi_model.pkl` dibuat dengan cloudpickle di Python 3.13 dan berisi bytecode fungsi. Di versi lain (mis. 3.14) proses crash dengan *access violation*; layanan kini menolak memuat model dan `/health` menampilkan alasannya.

**Keamanan:** pickle dapat menjalankan kode saat dimuat. Gunakan hanya file `fwi_model.pkl` yang dipercaya dan berasal dari pemilik proyek.


## Integrasi dua sensor node + Digital Twin + FWI

Topologi perangkat saat ini:

`NODE-02 (STM32 + DHT22 + RFM95W) ⇄ LoRa 922 MHz ⇄ Gateway N3 (ESP32 + RFM95W + TFT) ⇄ EMQX ⇄ Express → Python FWI → Socket.IO → Digital Twin 3D`

Website hanya menampilkan node fisik dari `VITE_PHYSICAL_NODES` (tidak ada mode DEMO, node virtual, maupun data sintetis). Sebelum telemetri pertama diterima, kartu node menampilkan "—". Detail kontrak MQTT dan protokol LoRa v2 ada di `panduan.md`.

### FWI per node saat REAL-TIME

- Suhu dan RH diambil langsung dari telemetri DHT22.
- Angin (km/jam), hujan (mm/24 jam), FFMC/DMC/DC sebelumnya, latitude, dan month tidak diukur DHT22. Operator wajib mengisinya dari data cuaca setempat di menu **Simulasi FWI** lalu menekan **Simpan parameter**. Tidak ada nilai default: sebelum diisi, FWI node tidak dihitung.
- Saat telemetri node diterima MQTT, Express mengirim gabungan data DHT22 + parameter tambahan ke Python FWI service. Hasil FWI dan komponennya dikirim ke frontend melalui Socket.IO.
- Nilai FWI mengisi label FWI pada kartu node dan label node di Digital Twin. Kategori FWI juga menjadi sumber `hotspot`/warna risiko pada Digital Twin. Status api (`fireState`) tetap terpisah dari indeks cuaca kebakaran.
- Parameter disimpan backend ke `backend/data/fwi-config.json` (tidak di-commit) sehingga bertahan setelah restart.

### Pengaturan mode REAL-TIME

Atur `PHYSICAL_NODES=NODE-02` di `backend/.env` dan `VITE_PHYSICAL_NODES=NODE-02` di `frontend/.env`. Jika kelak NODE-01 menjadi perangkat fisik dengan firmware protokol v2 (`NODE_ID 1`), tambahkan `NODE-01` ke kedua nilai tersebut. Restart backend dan Vite setelah mengubah `.env`. Pastikan Python FWI service, EMQX, gateway, dan NODE-02 aktif.

### Wiring STM32 Blue Pill + SX1278

| SX1278 | STM32 Blue Pill |
|---|---|
| NSS / CS | PA4 |
| SCK | PA5 |
| MISO | PA6 |
| MOSI | PA7 |
| RESET | PB0 |
| DIO0 | PA1 |
| VCC | 3.3V stabil |
| GND | GND |

DHT22 DATA ke PB1. Wiring dapat berbeda jika board STM32 bukan Blue Pill; sesuaikan definisi pin di firmware sebelum upload. Pastikan kedua node dan gateway menggunakan 433 MHz, sync word `0xF3`, SF9, BW125kHz, coding rate 4/5, dan CRC.

### Tampilan FWI (diagram Figure 1)

Halaman **Simulasi FWI** menampilkan hasil per node (live dari telemetri) dan hasil uji hitung dalam bentuk diagram Fire Weather Index System: observasi cuaca → FFMC/DMC/DC → ISI/BUI → FWI, lengkap dengan nilai tiap kotak. Di bawah diagram ada baris nilai numerik FFMC, DMC, DC, ISI, BUI, FWI (tombol **Salin JSON**) sebagai fitur yang nanti digabung dengan NDVI dan NDMI untuk model XGBoost. Komponennya dibuat di `frontend/src/components/FwiDiagram.jsx`.

### Halaman Simulasi FWI: masukan, peta hotspot, dan risiko

- **Masukan FWI** mengikuti parameter `fwi_model.pkl`. Suhu dan kelembapan dari sensor DHT22 (tidak diinput). Operator mengisi angin, hujan 24 jam, FFMC/DMC/DC hari sebelumnya, latitude, dan bulan.
- **Data citra satelit** per node: NDVI dan NDMI numerik (hasil pembacaan citra) serta posisi node pada peta (tombol *Tempatkan node di peta*, lalu klik peta). Disimpan backend di `backend/data/site-config.json` (endpoint `/api/site/:id`).
- **Peta hotspot**: sebelum ada hasil FWI peta menampilkan citra true color (`frontend/public/maps/true-color.jpg`). Setelah hasil FWI muncul, peta berganti ke citra NDMI (`frontend/public/maps/ndmi.png`, belum ada, lihat `frontend/public/maps/README.md`) dengan hotspot berwarna di lokasi tiap node: rendah, sedang, tinggi, sangat tinggi.
- **Risiko**: ditampilkan bersama FWI, NDMI, dan NDVI. Risiko akhir = hasil XGBoost bila layanan aktif, jika tidak memakai kategori FWI (≤1 rendah, ≤6 sedang, ≤13 tinggi, >13 sangat tinggi).

### XGBoost (folder `ml/xgboost`)

Fitur: FFMC, DMC, DC, ISI, BUI, FWI, NDVI, NDMI. Keluaran: RENDAH, SEDANG, TINGGI, SANGAT TINGGI.

```bash
cd ml/xgboost
pip install -r requirements.txt
python train_xgboost.py data_lapangan.csv        # kolom: lihat data_template.csv
uvicorn xgb_service:app --host 127.0.0.1 --port 8002
```
Backend memakai `XGB_SERVICE_URL` (default `http://127.0.0.1:8002`). `make_synthetic_test.py` hanya untuk menguji alur dengan data sintetis; model hasilnya bukan untuk keputusan nyata.


## Perubahan dashboard (9 Desember 2026)

- Peta Hotspot Risiko sekarang ditampilkan di Dashboard tepat setelah simulasi 3D.
- Lokasi node dapat diatur dari Dashboard: pilih node, lalu klik titik pada peta.
- Label peta menampilkan `PENYIRAMAN MENYALA` selama `ledSprinkler=true`, lalu `PENYIRAMAN PADAM` ketika perangkat melaporkan perubahan menjadi `false`.
- Input manual NDVI/NDMI di menu Simulasi FWI dihapus. Nilai ditampilkan baca-saja dari field `ndvi` dan `ndmi` pada telemetri node.
- Backend meneruskan `ndvi` dan `ndmi` dari MQTT ke prediksi XGBoost. Firmware/gateway atau pipeline pengolahan citra tetap perlu mengirim kedua field tersebut sebagai angka dalam rentang -1 sampai 1. Jika belum ada, XGBoost tidak dijalankan dan kategori FWI menjadi fallback.

**Catatan model:** XGBoost pada proyek ini menggunakan NDVI dan NDMI sebagai fitur masukan untuk memprediksi kelas risiko. Model ini tidak menghasilkan NDVI/NDMI. Nilai tersebut harus disediakan oleh proses pengolahan citra satelit/ML terpisah.
