# Pembaruan Otomatis NDVI/NDMI dari Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `ml/data/s2_indices.csv` bertambah otomatis tiap hari selama backend berjalan.

**Architecture:** Skrip Python mendapat mode `--incremental` (tarik jendela 10 hari, gabung ke CSV). Backend Node menjalankan skrip itu sebagai proses anak lewat timer (60 dtk setelah start, lalu tiap 24 jam), hanya mencatat ke log.

**Tech Stack:** Python 3.13 (`ml/.venv`, pytest), Node 24 (`node:test`, `child_process.spawn`).

**Spec:** `docs/superpowers/specs/2026-12-09-satellite-backend-schedule-design.md`

## Global Constraints

- Jendela inkremental: hari ini − 10 hari s.d. hari ini (UTC), inklusif.
- CSV belum ada → tarik penuh dari `--start` (default 2026-05-09) s.d. hari ini.
- Baris lama di dalam jendela untuk area yang ditarik diganti hasil terbaru; bila versi terbaru tidak lolos awan ≤ 20%, baris tanggal itu hilang. Baris di luar jendela tidak disentuh. CSV terurut (`area_id`, `date`).
- Skrip mencetak `"<n> baris baru, total <m> baris"` (n = kunci `area_id`+`date` yang sebelumnya tidak ada).
- Tanpa `--incremental` perilaku lama tidak berubah.
- Backend: mulai 60 000 ms setelah start, ulang tiap 86 400 000 ms, hentikan proses > 600 000 ms, lewati bila masih berjalan, nonaktif (satu baris log) bila `EE_PROJECT` kosong. Kegagalan apa pun tidak melempar ke luar.
- Python default: `../ml/.venv/Scripts/python.exe` relatif folder backend; override `SATELLITE_PYTHON`.
- Tidak ada endpoint API / event Socket.IO baru. `EE_PROJECT` tidak di-commit.

## Review Focus

1. Python venv / skrip tidak ditemukan (path salah) → log galat, backend tetap jalan. (Task 2, `test_missing_python_logs_error`)
2. Skrip menggantung (internet macet) → dihentikan setelah batas waktu, log galat, jalanan berikutnya tetap terjadwal. (Task 2, `test_timeout_kills_process`)
3. Timer berikutnya tiba saat jalanan sebelumnya belum selesai → dilewati, tidak ada dua proses menulis CSV bersamaan. (Task 2, `test_overlapping_run_skipped`)
4. CSV berisi area yang tidak ada lagi di `areas.json` → barisnya dibiarkan, tidak dihapus. (Task 1, `test_merge_keeps_other_areas`)
5. Versi terbaru suatu tanggal di jendela kini awan > 20% → baris lama hilang. (Task 1, `test_merge_drops_in_window_row_missing_from_new`)

---

### Task 1: Mode `--incremental` di skrip satelit

**Files:**
- Modify: `ml/satellite/rows.py`
- Modify: `ml/satellite/s2_indices.py`
- Test: `ml/satellite/tests/test_incremental.py`

**Interfaces:**
- Consumes: `to_rows`, `write_csv`, `COLUMNS` (rows.py); `load_areas` (areas.py); `gee.area_stats`.
- Produces:
  - `rows.read_csv(path: Path) -> list[dict]` — `[]` bila file tidak ada; kolom angka jadi `float`.
  - `rows.merge_rows(old: list[dict], new: list[dict], area_ids: set[str], start: date, end: date) -> list[dict]`
  - `s2_indices.incremental_range(csv_exists: bool, start: date, today: date) -> tuple[date, date]`
  - `s2_indices.utc_today() -> date` (dipatch di tes)
  - argumen CLI `--incremental` (flag).

- [ ] **Step 1: Tulis tes yang gagal**

```python
def r(area, d, ndvi=0.5):
    return {"area_id": area, "date": d, "ndvi_mean": ndvi, "ndmi_mean": 0.1,
            "ndmi_dry_pct": 10.0, "valid_pct": 90.0, "cloud_pct": 0.0}

W = dict(area_ids={"a"}, start=date(2026, 11, 29), end=date(2026, 12, 9))

def test_merge_replaces_in_window_and_keeps_outside():
    old = [r("a", "2026-11-20"), r("a", "2026-12-01", 0.3)]
    out = merge_rows(old, [r("a", "2026-12-01", 0.4), r("a", "2026-12-06")], **W)
    assert [(x["date"], x["ndvi_mean"]) for x in out] == [("2026-11-20", 0.5), ("2026-12-01", 0.4), ("2026-12-06", 0.5)]

def test_merge_drops_in_window_row_missing_from_new():
    assert merge_rows([r("a", "2026-12-01")], [], **W) == []

def test_merge_keeps_other_areas():
    assert merge_rows([r("b", "2026-12-01")], [], **W) == [r("b", "2026-12-01")]

def test_read_csv_roundtrip(tmp_path):
    p = tmp_path / "x.csv"; write_csv(p, [r("a", "2026-12-01")])
    assert read_csv(p) == [r("a", "2026-12-01")]
    assert read_csv(tmp_path / "none.csv") == []

def test_incremental_range():
    t = date(2026, 12, 9)
    assert incremental_range(True, date(2026, 5, 9), t) == (date(2026, 11, 29), t)
    assert incremental_range(False, date(2026, 5, 9), t) == (date(2026, 5, 9), t)

def test_incremental_main_merges(tmp_path, monkeypatch, capsys):
    out = tmp_path / "s.csv"; write_csv(out, [r("baluran_uji_1", "2026-11-15"), r("baluran_uji_1", "2026-12-01")])
    monkeypatch.setenv("EE_PROJECT", "x")
    monkeypatch.setattr(s2_indices, "utc_today", lambda: date(2026, 12, 9))
    fake = types.SimpleNamespace(init=lambda p: None, area_stats=lambda a, s, e: [
        {"date": "2026-12-07", "ndvi_mean": 0.35, "ndmi_mean": 0.09, "dry_frac": 0.2, "valid_frac": 0.9, "cloud_frac": 0.1}])
    monkeypatch.setitem(sys.modules, "gee", fake)
    assert main(["--incremental", "--out", str(out)]) == 0
    assert [x["date"] for x in read_csv(out)] == ["2026-11-15", "2026-12-07"]
    assert "1 baris baru, total 2 baris" in capsys.readouterr().out
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests/test_incremental.py -v`
Expected: FAIL (ImportError `read_csv` / `merge_rows`)

- [ ] **Step 3: Implementasikan `read_csv`, `merge_rows` (rows.py) dan `utc_today`, `incremental_range`, flag `--incremental` di `main` (s2_indices.py)**

`main` saat `--incremental`: `old = read_csv(out)`; `start, end = incremental_range(out.exists(), a.start, utc_today())`; tarik semua area; `merged = merge_rows(old, new, {ids area}, start, end)`; `n = jumlah kunci di merged yang tidak ada di old`; tulis; cetak kalimat persis dari Global Constraints. Impor `gee` lewat `import gee` di dalam `main` (sudah begitu) agar patch `sys.modules` bekerja.

- [ ] **Step 4: Jalankan semua tes Python**

Run: `ml/.venv/Scripts/python -m pytest ml/satellite/tests -q`
Expected: PASS (16 lama + 6 baru)

- [ ] **Step 5: Uji nyata**

Run: `EE_PROJECT=deteksi-hotspot ml/.venv/Scripts/python ml/satellite/s2_indices.py --incremental`
Expected: `"<n> baris baru, total <m> baris"`, m ≥ 39; baris sebelum 2026-11-29 identik dengan sebelumnya (`git diff ml/data/s2_indices.csv` hanya menyentuh tanggal ≥ 2026-11-29).

- [ ] **Step 6: Commit**

```bash
git add ml/satellite/rows.py ml/satellite/s2_indices.py ml/satellite/tests/test_incremental.py ml/data/s2_indices.csv
git commit -m "feat(satellite): mode --incremental (jendela 10 hari, gabung ke CSV)"
```

---

### Task 2: Penjadwal di backend

**Files:**
- Create: `backend/src/satellite.js`
- Modify: `backend/src/config.js` (tambah `eeProject`, `satellitePython`)
- Modify: `backend/src/server.js` (panggil `startSatelliteSchedule` setelah `httpServer.listen`)
- Modify: `backend/.env.example` (`EE_PROJECT=`, komentar `SATELLITE_PYTHON`)
- Modify: `backend/package.json` (`"test": "node --test test/"`)
- Test: `backend/test/satellite.test.js`

**Interfaces:**
- Consumes: CLI `s2_indices.py --incremental` (Task 1) — exit 0 + baris ringkasan di stdout.
- Produces:
  - `runSatelliteOnce({ project, python, script, cwd, timeoutMs, log }) -> Promise<{ ok: boolean, message: string }>` — tidak pernah reject.
  - `startSatelliteSchedule({ project, python, script, cwd, initialDelayMs = 60000, intervalMs = 86400000, timeoutMs = 600000, log = console }) -> () => void` (fungsi berhenti; `null`-op bila `project` kosong).
  - `config.eeProject: string`, `config.satellitePython: string` (absolut).

- [ ] **Step 1: Tulis tes yang gagal** (`node:test`; "python" palsu = `process.execPath` menjalankan skrip JS sementara)

```js
test('sukses: log ringkasan', async () => {
  const r = await runSatelliteOnce(opts(`console.log("2 baris baru, total 41 baris")`));
  assert.deepEqual(r, { ok: true, message: '2 baris baru, total 41 baris' });
});
test('exit != 0: ok false, pesan dari stderr', async () => {
  const r = await runSatelliteOnce(opts(`console.error("Earth Engine menolak"); process.exit(2)`));
  assert.equal(r.ok, false); assert.match(r.message, /Earth Engine menolak/);
});
test('test_missing_python_logs_error', async () => {
  const r = await runSatelliteOnce({ ...opts(''), python: 'C:/tidak/ada/python.exe' });
  assert.equal(r.ok, false);
});
test('test_timeout_kills_process', async () => {
  const r = await runSatelliteOnce({ ...opts(`setTimeout(()=>{}, 60000)`), timeoutMs: 300 });
  assert.equal(r.ok, false); assert.match(r.message, /batas waktu/);
});
test('test_overlapping_run_skipped', async () => {
  const logs = []; const o = { ...opts(`setTimeout(()=>console.log("1 baris baru, total 1 baris"), 400)`), log: logger(logs) };
  const a = runSatelliteOnce(o), b = await runSatelliteOnce(o);
  assert.match(b.message, /masih berjalan/); await a;
});
test('project kosong: nonaktif, satu log', () => {
  const logs = []; const stop = startSatelliteSchedule({ ...opts(''), project: '', log: logger(logs) });
  stop(); assert.equal(logs.length, 1); assert.match(logs[0], /nonaktif/);
});
```

(`opts(code)` menulis `code` ke file sementara dan mengembalikan `{ project: 'x', python: process.execPath, script: <file>, cwd: <tmp>, timeoutMs: 5000, log: logger([]) }`.)

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `cd backend; node --test test/`
Expected: FAIL (modul `../src/satellite.js` tidak ada)

- [ ] **Step 3: Implementasikan `backend/src/satellite.js`**

`spawn(python, [script, '--incremental'], { cwd, env: { ...process.env, EE_PROJECT: project } })`; `message` = baris terakhir stdout yang cocok `/baris baru, total/` saat sukses, atau baris terakhir stderr / pesan error spawn saat gagal; timeout → `kill()` + `"melewati batas waktu"`. Flag modul `running` untuk lewati tumpang-tindih (`"masih berjalan, dilewati"`). Setiap hasil dicatat `log.log('[Satelit] ' + message)` / `log.error(...)`. Jadwal: `setTimeout(initialDelayMs)` lalu `setInterval(intervalMs)`, keduanya `.unref()`.

- [ ] **Step 4: Sambungkan konfigurasi dan server**

`config.js`: `eeProject: process.env.EE_PROJECT || ''`, `satellitePython: path.resolve(<folder backend>, process.env.SATELLITE_PYTHON || '../ml/.venv/Scripts/python.exe')`. `server.js`: setelah listen, `startSatelliteSchedule({ project: config.eeProject, python: config.satellitePython, script: <repo>/ml/satellite/s2_indices.py, cwd: <repo> })`. Tambah `EE_PROJECT=deteksi-hotspot` ke `backend/.env` lokal (tidak di-commit).

- [ ] **Step 5: Jalankan tes**

Run: `cd backend; node --test test/`
Expected: PASS (6 tes)

- [ ] **Step 6: Uji nyata**

Jalankan backend (`PORT=4100 node src/server.js`), tunggu ±70 dtk.
Expected: log `[Satelit] <n> baris baru, total <m> baris`; backend tetap melayani `/health`.

- [ ] **Step 7: Commit**

```bash
git add backend/src/satellite.js backend/src/config.js backend/src/server.js backend/.env.example backend/package.json backend/test/satellite.test.js
git commit -m "feat(backend): jadwalkan pembaruan NDVI/NDMI harian"
```
