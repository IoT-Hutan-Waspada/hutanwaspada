# Penarik NDVI/NDMI Sentinel-2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Skrip Python yang menarik rata-rata NDVI/NDMI Sentinel-2 L2A per area per tanggal dari Google Earth Engine dan menyimpannya ke `ml/data/s2_indices.csv`.

**Architecture:** Bagian murni Python (baca konfigurasi area, ubah hasil mentah jadi baris CSV, tulis CSV, argumen CLI) dipisah dari bagian Earth Engine (`gee.py`) agar bisa diuji tanpa login. Seluruh perhitungan piksel terjadi di server GEE; klien hanya menerima satu daftar ringkasan per area via satu `getInfo()`.

**Tech Stack:** Python 3.13 (venv `ml/.venv` yang sudah ada), `earthengine-api`, `pytest`.

**Spec:** `docs/superpowers/specs/2026-12-09-sentinel2-ndvi-ndmi-design.md`

## Global Constraints

- Koleksi: `COPERNICUS/S2_SR_HARMONIZED`; reflektansi = DN / 10000 (rasio NDVI/NDMI tidak terpengaruh skala).
- Mask SCL: pertahankan hanya kelas 4 dan 5.
- NDVI = (B8 − B4)/(B8 + B4); NDMI = (B8 − B11)/(B8 + B11); skala reduksi 10 m.
- Citra pada tanggal (UTC) yang sama digabung menjadi satu baris.
- Kolom CSV persis dan berurutan: `area_id,date,ndvi_mean,ndmi_mean,ndmi_dry_pct,valid_pct`; `date` = `YYYY-MM-DD` UTC.
- Baris dengan 0 piksel valid tidak ditulis; tidak ada interpolasi/pengisian.
- Area awal: id `baluran_uji_1`, nama `TN Baluran - Area Pengujian 1`, bbox `[114.383040, -7.926090, 114.392110, -7.917110]`, node_ids `["NODE-02"]`.
- Rentang default: `--start 2026-05-09 --end 2026-12-09`, keduanya inklusif.
- Project GEE dari env `EE_PROJECT`; kredensial tidak di-commit.
- Semua pesan ke pengguna berbahasa Indonesia.

## Review Focus

1. `EE_PROJECT` kosong atau belum `earthengine authenticate` → pesan jelas apa yang harus dijalankan, exit code 2, tanpa traceback panjang. (Task 3, `test_missing_project_exits_2`)
2. Rentang tanggal tanpa citra sama sekali → CSV tetap dibuat berisi header saja, pesan "0 baris", exit 0. (Task 2, `test_write_csv_empty_writes_header`)
3. Tanggal tertutup awan penuh (`valid_frac` 0 / `ndvi_mean` None) → baris dibuang, bukan ditulis kosong. (Task 2, `test_to_rows_drops_no_valid_pixels`)
4. Bbox terbalik/di luar batas di `areas.json` atau id ganda → error yang menyebut id area. (Task 1)
5. `--end` sebelum `--start` / format tanggal salah → error argparse, exit 2. (Task 3, `test_parse_args_rejects_end_before_start`)

Selain itu: menjalankan ulang menimpa CSV (bukan menambah baris ganda) — Task 2, `test_write_csv_overwrites`.

---

### Task 1: Konfigurasi area + pemuat

**Files:**
- Create: `ml/satellite/__init__.py` (kosong)
- Create: `ml/satellite/areas.json`
- Create: `ml/satellite/areas.py`
- Create: `ml/satellite/requirements.txt` (`earthengine-api`, `pytest`)
- Test: `ml/satellite/tests/test_areas.py`

**Interfaces:**
- Produces: `@dataclass(frozen=True) class Area: id: str; name: str; bbox: tuple[float, float, float, float]; node_ids: tuple[str, ...]` dan `load_areas(path: Path) -> list[Area]` (raise `ValueError` berpesan Indonesia yang memuat id area).

- [ ] **Step 1: Pasang dependensi**

Run: `ml/.venv/Scripts/python -m pip install -r ml/satellite/requirements.txt`
Expected: selesai tanpa error; `ml/.venv/Scripts/python -c "import ee, pytest"` sukses.

- [ ] **Step 2: Tulis `areas.json`** berisi satu objek di array dengan nilai area awal dari Global Constraints (kunci: `id`, `name`, `bbox`, `node_ids`).

- [ ] **Step 3: Tulis tes yang gagal**

```python
def test_load_default_areas():
    areas = load_areas(Path("ml/satellite/areas.json"))
    assert areas == [Area("baluran_uji_1", "TN Baluran - Area Pengujian 1",
                          (114.383040, -7.926090, 114.392110, -7.917110), ("NODE-02",))]

@pytest.mark.parametrize("bbox", [[114.39, -7.93, 114.38, -7.92],   # barat > timur
                                  [114.38, -7.91, 114.39, -7.92],   # selatan > utara
                                  [190, -7.93, 191, -7.92],         # bujur di luar ±180
                                  [114.38, -7.93, 114.39]])         # bukan 4 angka
def test_invalid_bbox_names_area(tmp_path, bbox):
    p = tmp_path / "a.json"; p.write_text(json.dumps([{"id": "x1", "name": "X", "bbox": bbox, "node_ids": []}]))
    with pytest.raises(ValueError, match="x1"):
        load_areas(p)

def test_duplicate_id_rejected(tmp_path):
    a = {"id": "dup", "name": "D", "bbox": [114.38, -7.93, 114.39, -7.92], "node_ids": []}
    p = tmp_path / "a.json"; p.write_text(json.dumps([a, a]))
    with pytest.raises(ValueError, match="dup"):
        load_areas(p)
```

- [ ] **Step 4: Jalankan, pastikan gagal**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests/test_areas.py -v`
Expected: FAIL (ImportError `areas`)

- [ ] **Step 5: Implementasikan `Area` dan `load_areas` di `ml/satellite/areas.py`**

Validasi: bbox tepat 4 angka, barat < timur, selatan < utara, bujur ∈ [−180, 180], lintang ∈ [−90, 90]; id unik.

- [ ] **Step 6: Jalankan, pastikan lulus**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests/test_areas.py -v`
Expected: PASS (6 tes)

- [ ] **Step 7: Commit**

```bash
git add ml/satellite/__init__.py ml/satellite/areas.json ml/satellite/areas.py ml/satellite/requirements.txt ml/satellite/tests/test_areas.py
git commit -m "feat(satellite): konfigurasi area dan pemuatnya"
```

---

### Task 2: Ubah ringkasan mentah jadi baris CSV

**Files:**
- Create: `ml/satellite/rows.py`
- Test: `ml/satellite/tests/test_rows.py`

**Interfaces:**
- Consumes: —
- Produces:
  - `COLUMNS = ["area_id", "date", "ndvi_mean", "ndmi_mean", "ndmi_dry_pct", "valid_pct"]`
  - `to_rows(area_id: str, stats: list[dict]) -> list[dict]` — `stats` item: `{"date": "YYYY-MM-DD", "ndvi_mean": float|None, "ndmi_mean": float|None, "dry_frac": float|None, "valid_frac": float|None}` (pecahan 0–1, bentuk keluaran `gee.area_stats`). Buang item dengan `valid_frac` None/0 atau `ndvi_mean`/`ndmi_mean` None. `ndmi_dry_pct = dry_frac*100`, `valid_pct = valid_frac*100`. NDVI/NDMI dibulatkan 4 desimal, persen 2 desimal. Urut naik menurut `date`.
  - `write_csv(path: Path, rows: list[dict]) -> None` — membuat folder induk, menimpa file, header = `COLUMNS`.

- [ ] **Step 1: Tulis tes yang gagal**

```python
def test_to_rows_converts_and_rounds():
    stats = [{"date": "2026-11-15", "ndvi_mean": 0.712345, "ndmi_mean": -0.031234, "dry_frac": 0.5512, "valid_frac": 0.92}]
    assert to_rows("baluran_uji_1", stats) == [{"area_id": "baluran_uji_1", "date": "2026-11-15",
        "ndvi_mean": 0.7123, "ndmi_mean": -0.0312, "ndmi_dry_pct": 55.12, "valid_pct": 92.0}]

def test_to_rows_drops_no_valid_pixels():
    stats = [{"date": "2026-06-01", "ndvi_mean": None, "ndmi_mean": None, "dry_frac": None, "valid_frac": 0.0},
             {"date": "2026-06-06", "ndvi_mean": 0.3, "ndmi_mean": 0.1, "dry_frac": 0.0, "valid_frac": None}]
    assert to_rows("a", stats) == []

def test_to_rows_sorted_by_date():
    s = lambda d: {"date": d, "ndvi_mean": 0.3, "ndmi_mean": 0.1, "dry_frac": 0.0, "valid_frac": 1.0}
    assert [r["date"] for r in to_rows("a", [s("2026-07-02"), s("2026-05-10")])] == ["2026-05-10", "2026-07-02"]

def test_write_csv_empty_writes_header(tmp_path):
    p = tmp_path / "sub" / "out.csv"; write_csv(p, [])
    assert p.read_text().splitlines() == [",".join(COLUMNS)]

def test_write_csv_overwrites(tmp_path):
    p = tmp_path / "out.csv"
    row = {"area_id": "a", "date": "2026-05-10", "ndvi_mean": 0.3, "ndmi_mean": 0.1, "ndmi_dry_pct": 0.0, "valid_pct": 100.0}
    write_csv(p, [row]); write_csv(p, [row])
    assert len(p.read_text().splitlines()) == 2
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests/test_rows.py -v`
Expected: FAIL (ImportError `rows`)

- [ ] **Step 3: Implementasikan `COLUMNS`, `to_rows`, `write_csv` di `ml/satellite/rows.py`** (pakai `csv.DictWriter`, `newline=""`, encoding utf-8).

- [ ] **Step 4: Jalankan, pastikan lulus**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests -v`
Expected: PASS (semua tes Task 1 + 2)

- [ ] **Step 5: Commit**

```bash
git add ml/satellite/rows.py ml/satellite/tests/test_rows.py
git commit -m "feat(satellite): konversi ringkasan ke baris CSV"
```

---

### Task 3: Kueri Earth Engine + CLI, lalu tarik data asli

**Files:**
- Create: `ml/satellite/gee.py`
- Create: `ml/satellite/s2_indices.py`
- Create: `ml/data/s2_indices.csv` (hasil jalan nyata, di-commit)
- Modify: `README.md` (bagian baru "Data satelit NDVI/NDMI": cara login GEE, set `EE_PROJECT`, perintah jalan)
- Test: `ml/satellite/tests/test_cli.py`

**Interfaces:**
- Consumes: `load_areas`, `Area` (Task 1); `to_rows`, `write_csv` (Task 2).
- Produces:
  - `gee.init(project: str) -> None` — `ee.Initialize(project=project)`.
  - `gee.area_stats(area: Area, start: date, end: date) -> list[dict]` — bentuk item seperti input `to_rows`; `end` inklusif.
  - `s2_indices.parse_args(argv: list[str]) -> argparse.Namespace` dengan `start: date`, `end: date`, `areas: Path` (default `ml/satellite/areas.json`), `out: Path` (default `ml/data/s2_indices.csv`).
  - `s2_indices.main(argv: list[str] | None = None) -> int`.

- [ ] **Step 1: Tulis tes yang gagal (tanpa jaringan)**

```python
def test_parse_args_defaults():
    a = parse_args([])
    assert (a.start, a.end) == (date(2026, 5, 9), date(2026, 12, 9))
    assert a.out == Path("ml/data/s2_indices.csv")

def test_parse_args_rejects_end_before_start():
    with pytest.raises(SystemExit) as e:
        parse_args(["--start", "2026-12-09", "--end", "2026-05-09"])
    assert e.value.code == 2

def test_parse_args_rejects_bad_date():
    with pytest.raises(SystemExit):
        parse_args(["--start", "09-05-2026"])

def test_missing_project_exits_2(monkeypatch, capsys):
    monkeypatch.delenv("EE_PROJECT", raising=False)
    assert main([]) == 2
    assert "EE_PROJECT" in capsys.readouterr().err
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests/test_cli.py -v`
Expected: FAIL (ImportError `s2_indices`)

- [ ] **Step 3: Implementasikan `gee.py`**

Algoritma (seluruhnya server-side, satu `getInfo()` per area):

```text
geom  = ee.Geometry.Rectangle(area.bbox)               # EPSG:4326
coll  = S2_SR_HARMONIZED.filterBounds(geom).filterDate(start, end + 1 hari)
dates = distinct(coll.aggregate_array('system:time_start') → format 'YYYY-MM-dd' UTC)
untuk tiap tanggal d (ee.List.map → ee.Feature, lalu FeatureCollection.getInfo):
  img   = coll.filterDate(d, d + 1 hari).mosaic()
  valid = SCL ∈ {4,5}
  ndvi  = normalizedDifference(['B8','B4']).updateMask(valid)
  ndmi  = normalizedDifference(['B8','B11']).updateMask(valid)
  dry   = ndmi.lt(0)                                    # ikut termask valid
  vfrac = valid.unmask(0).clip(geom)                    # 0/1 di seluruh area
  stats = Image.cat(ndvi, ndmi, dry, vfrac).reduceRegion(mean, geom,
          crs='EPSG:32750', scale=10, maxPixels=1e8)
  → {date, ndvi_mean, ndmi_mean, dry_frac, valid_frac}  (None bila tidak ada piksel)
```

`EPSG:32750` = UTM 50S (Baluran); dipakai karena `mosaic()` menghilangkan proyeksi asli.

- [ ] **Step 4: Implementasikan `s2_indices.py`**

`main`: parse args → bila `EE_PROJECT` kosong cetak ke stderr `EE_PROJECT belum diisi. Jalankan 'earthengine authenticate' sekali, lalu set EE_PROJECT=<id project Google Cloud>.` dan return 2 → `gee.init`; tangkap `ee.EEException` saat init/kueri → pesan Indonesia singkat ke stderr, return 2 → untuk tiap area kumpulkan `to_rows(area.id, gee.area_stats(...))` → `write_csv` → cetak `"<n> baris ditulis ke <out>"` → return 0. `if __name__ == "__main__": sys.exit(main())`. Impor `ee` hanya di `gee.py` agar tes CLI tidak butuh login.

- [ ] **Step 5: Jalankan tes, pastikan lulus**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests -v`
Expected: PASS (semua tes)

- [ ] **Step 6: Login GEE (oleh pengguna, interaktif)**

Pengguna menjalankan `! ml/.venv/Scripts/earthengine authenticate` dan memberi id project Google Cloud yang terdaftar di Earth Engine; set `EE_PROJECT` untuk sesi itu.

- [ ] **Step 7: Tarik data asli**

Run: `ml/.venv/Scripts/python ml/satellite/s2_indices.py`
Expected: `"<n> baris ditulis ke ml/data/s2_indices.csv"` dengan n kira-kira 30–45; periksa CSV: semua tanggal dalam 2026-05-09..2026-12-09, `valid_pct` ∈ (0, 100], NDVI/NDMI ∈ [−1, 1], tidak ada tanggal ganda.

- [ ] **Step 8: Cek silang satu tanggal**

Bandingkan baris 2026-11-15 (bila ada) dengan nilai NDMI area yang sama di Copernicus Browser/GEE Code Editor; selisih rata-rata seharusnya kecil (< 0.05). Laporkan bila tidak.

- [ ] **Step 9: Tambah bagian README, commit**

```bash
git add ml/satellite/gee.py ml/satellite/s2_indices.py ml/satellite/tests/test_cli.py ml/data/s2_indices.csv README.md
git commit -m "feat(satellite): tarik NDVI/NDMI Sentinel-2 dari GEE untuk TN Baluran"
```
