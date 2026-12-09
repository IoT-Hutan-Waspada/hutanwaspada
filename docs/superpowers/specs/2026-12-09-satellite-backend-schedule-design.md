# Desain: Pembaruan otomatis NDVI/NDMI dari backend (sementara)

Tanggal: 2026-12-09 · Status: disetujui
Lanjutan dari `2026-12-09-sentinel2-ndvi-ndmi-design.md`.

## Maksud
Sentinel-2 terus melintas (tiap 2–5 hari). CSV `ml/data/s2_indices.csv` harus ikut
bertambah selama backend berjalan, tanpa menjalankan skrip manual. Data hanya untuk
melatih/menjalankan XGBoost nanti (bersama FWI). Solusi sementara.

## Tujuan
- Backend menjalankan skrip satelit otomatis sekali sehari.
- Skrip hanya menambah tanggal baru (mode inkremental), tidak menimpa data lama.

## Bukan tujuan
- Endpoint API, event Socket.IO, tampilan di website.
- Service account / server lain (login GEE lokal di laptop ini dipakai).
- Database; XGBoost.

## Anti-tujuan
- Kegagalan GEE (internet, kuota, login kedaluwarsa) tidak boleh mematikan backend atau layanan FWI.
- Tidak ada baris ganda dan tidak ada nilai karangan.
- `EE_PROJECT` dan kredensial tidak masuk repo.

## Pendekatan
| Pendekatan | Keputusan |
|---|---|
| **A. Backend Node menjalankan `s2_indices.py --incremental` sebagai proses anak, timer harian** | **Dipilih pengguna** (paling sedikit kode baru, kegagalan terisolasi) |
| B. Endpoint `/satellite/refresh` di `fwi_service.py` | Ditolak: mencampur urusan FWI dan satelit |
| C. Layanan Python ketiga dengan APScheduler | Ditolak: satu proses lagi yang harus dinyalakan |

## Rancangan
**Skrip (`ml/satellite/s2_indices.py`), flag baru `--incremental`:**
- CSV belum ada → tarik penuh dari `--start` (default 2026-05-09) sampai hari ini (UTC).
- CSV ada → tarik jendela 10 hari terakhir (hari ini − 10 s.d. hari ini, UTC), karena citra
  baru muncul di GEE ±1–3 hari setelah lintasan.
- Semua baris lama di dalam jendela (area yang ditarik, tanggal dalam jendela) diganti hasil
  tarikan terbaru; baris di luar jendela tidak disentuh. Aturan awan ≤ 20% berlaku pada versi
  terbaru: versi baru ≤ 20% menggantikan baris lama; bila versi terbaru > 20%, baris tanggal itu
  dihapus (setiap baris CSV selalu memenuhi syarat 20% menurut data terbaru — ditetapkan pengguna).
  Tulis ulang CSV terurut (area_id, date).
- Cetak `"<n> baris baru, total <m> baris"`.
- Tanpa `--incremental` perilaku lama tetap (tarik rentang, timpa CSV).

**Backend (`backend/src/satellite.js`, dipanggil dari `server.js`):**
- `startSatelliteSchedule()`: jalankan pertama 60 detik setelah backend hidup, lalu tiap 24 jam.
- Jalankan `<SATELLITE_PYTHON> ml/satellite/s2_indices.py --incremental` dengan env `EE_PROJECT`.
- Lewati bila jalanan sebelumnya belum selesai; hentikan proses bila > 10 menit.
- Catat ringkasan ke log (`[Satelit] 2 baris baru, total 41 baris` / pesan galat). Backend tetap jalan apa pun hasilnya.
- Nonaktif (satu baris log, tanpa error) bila `EE_PROJECT` kosong.

**Konfigurasi `backend/.env`:**
- `EE_PROJECT=<id project Google Cloud>`
- `SATELLITE_PYTHON` (opsional; default `../ml/.venv/Scripts/python.exe` relatif ke folder backend).

## Diserahkan ke pembuat
- Nama fungsi internal, format log persis, cara mengurai keluaran skrip.
