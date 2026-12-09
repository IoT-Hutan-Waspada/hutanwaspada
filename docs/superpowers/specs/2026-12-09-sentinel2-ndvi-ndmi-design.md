# Desain: Penarik data NDVI/NDMI Sentinel-2 (Google Earth Engine)

Tanggal: 2026-12-09 · Status: disetujui

## Maksud
Menghasilkan tabel angka NDVI (kerapatan vegetasi) dan NDMI (kelembapan vegetasi)
per area per tanggal lintasan Sentinel-2. Tahap berikutnya (di luar dokumen ini):
angka ini digabung dengan FWI dari sensor node (DHT22 + layanan FWI) lalu diklasifikasi
XGBoost menjadi RENDAH / SEDANG / TINGGI / SANGAT TINGGI untuk memperkirakan titik hotspot.

Tahap ini adalah **uji awal**: jangkauan alat (node LoRa) masih kecil, jadi hanya satu
area ±1 km² di Taman Nasional Baluran. Area diperluas nanti seiring jangkauan alat.

## Tujuan
- Skrip Python yang menarik NDVI dan NDMI dari Sentinel-2 L2A untuk daftar area dan rentang tanggal.
- Keluaran CSV satu baris per area per tanggal.
- Menambah area cukup dengan mengubah file konfigurasi, tanpa mengubah kode.

## Bukan tujuan
- Deep learning (tidak diperlukan: NDVI/NDMI dihitung langsung dari reflektansi band).
- XGBoost, pelabelan risiko, penggabungan dengan FWI sensor.
- Integrasi ke backend/website, penjadwalan otomatis.
- Mengunduh file citra (GeoTIFF).

## Anti-tujuan
- Tidak ada nilai karangan: tanggal yang seluruh pikselnya tertutup awan / tidak valid
  tidak ditulis; tidak ada interpolasi atau pengisian nilai kosong.
- Kredensial (akun GEE, project ID) tidak masuk repo.

## Batasan
- Area awal `baluran_uji_1` (TN Baluran, Jawa Timur), persegi panjang EPSG:4326:
  bujur 114.383040–114.392110, lintang −7.926090 – −7.917110 (±1 km²).
- Rentang tanggal awal: 2026-05-09 s.d. 2026-12-09 (inklusif).
- Perkiraan hasil: ±40–45 lintasan, ±30–40 baris setelah awan dibuang.

## Pendekatan yang dipertimbangkan
| Pendekatan | Ringkas | Keputusan |
|---|---|---|
| Deep learning citra → angka | Model belajar mengubah citra jadi angka | Ditolak: NDVI/NDMI sudah berupa rumus pasti dari band; DL hanya menambah galat |
| Unduh manual (Copernicus Browser) + skrip lokal | Pengguna mengunduh TIFF float32, skrip meringkas | Ditolak: repot untuk banyak tanggal; unduhan awal yang dicoba ternyata berisi warna visual (RGB 8-bit / 0–1 kelipatan 1/255), bukan nilai indeks |
| Copernicus Sentinel Hub API | Skrip menarik data via OAuth | Ditolak: perlu OAuth client + kuota; tidak ada keunggulan data |
| **Google Earth Engine (Python `earthengine-api`)** | Perhitungan di server Google, hasil tabel | **Dipilih** (keputusan Claude, pengguna menyerahkan pilihan platform): pengguna sudah memakai GEE, sumber data sama (Sentinel-2 L2A), paling mudah untuk banyak tanggal/area |

## Rancangan
**Data:** koleksi `COPERNICUS/S2_SR_HARMONIZED` (reflektansi permukaan, sudah diharmonisasi
offset baseline 04.00). Reflektansi = DN / 10000.

**Per citra yang menutupi area dalam rentang tanggal:**
1. Mask SCL: pertahankan kelas 4 (vegetasi) dan 5 (tanah terbuka); buang lainnya
   (0 no data, 1 jenuh, 2 bayangan gelap, 3 bayangan awan, 6 air, 7 tak terklasifikasi,
   8/9 awan, 10 cirrus, 11 salju).
2. NDVI = (B8 − B4) / (B8 + B4); NDMI = (B8A − B11) / (B8A + B11) (sama dengan layer
   Moisture index Copernicus, ditetapkan pengguna). B8A dan B11 (20 m) diresampling ke grid 10 m.
3. Beberapa citra pada tanggal yang sama (tile bertumpuk) digabung menjadi satu per tanggal.
4. Ringkas atas area: rata-rata NDVI, rata-rata NDMI, % piksel NDMI < 0,
   % piksel valid terhadap total piksel area. Skala reduksi 10 m.
5. Baris dengan 0 piksel valid tidak ditulis.
6. Awan di dalam area (SCL 3, 8, 9, 10) dihitung per tanggal; baris dengan awan > 20%
   dibuang (permintaan pengguna; diukur di area, bukan metadata awan seluruh citra).
   Batas bisa diubah dengan `--max-cloud`.

**Keluaran** `ml/data/s2_indices.csv`:

| kolom | arti |
|---|---|
| area_id | id area dari konfigurasi |
| date | tanggal lintasan (YYYY-MM-DD, UTC) |
| ndvi_mean | rata-rata NDVI piksel valid |
| ndmi_mean | rata-rata NDMI piksel valid |
| ndmi_dry_pct | % piksel valid dengan NDMI < 0 |
| valid_pct | % piksel area yang valid (SCL 4/5) |
| cloud_pct | % piksel area tertutup awan/bayangan awan (≤ 20) |

**Konfigurasi area:** file terpisah (mis. `ml/satellite/areas.json`) berisi daftar
`{id, nama, bbox:[barat, selatan, timur, utara], node_ids:[...]}`. Isi awal: `baluran_uji_1`
(node_ids: `NODE-02`). `node_ids` dicatat agar tahap berikutnya bisa menggabungkan
FWI sensor per node dengan baris NDVI/NDMI berdasarkan area dan tanggal (keputusan Claude).

**Antarmuka:** `python ml/satellite/s2_indices.py --start 2026-05-09 --end 2026-12-09`
(nilai default sama dengan rentang awal).

**Autentikasi:** sekali `earthengine authenticate`; project Google Cloud dibaca dari
variabel lingkungan (`EE_PROJECT`), tidak di-commit.

## Diserahkan ke pembuat
- Struktur kode, nama fungsi, penanganan galat jaringan/kuota GEE.
- Pembulatan angka di CSV, urutan baris.
- Dependensi ditambahkan ke `ml/requirements.txt` atau file requirements terpisah.
