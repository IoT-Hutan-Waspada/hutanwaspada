"""Gabungkan data FWI (fwi_synthetic.csv) dengan NDVI/NDMI satelit (s2_indices.csv) jadi data latih.

- Kunci gabung: bulan. Tiap baris FWI dipasangkan dengan satu citra satelit acak dari bulan yang
  sama. Bulan tanpa citra (Des–Apr) dibuang: NDVI/NDMI tidak dikarang.
- Label akhir = kategori FWI digeser oleh kekeringan vegetasi (ndmi_dry_pct):
    >= DRY_PCT  -> naik 1 kelas (vegetasi kering, api mudah menyebar)
    <= WET_PCT  -> turun 1 kelas (vegetasi lembap)
  shortcut: aturan label buatan sendiri, ganti dengan label nyata (titik api FIRMS / petugas) bila ada.
- Kelas diseimbangkan dengan memotong ke jumlah kelas terkecil.
Jalankan: ml/.venv/Scripts/python ml/merge_fwi_s2.py
"""
import csv
import random
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
OUT = DATA / "training_merged.csv"
CLASSES = ["RENDAH", "SEDANG", "TINGGI", "SANGAT TINGGI"]
DRY_PCT, WET_PCT = 50.0, 15.0
S2_COLS = ["date", "ndvi_mean", "ndmi_mean", "ndmi_dry_pct"]


def label(fwi_category, ndmi_dry_pct):
    i = CLASSES.index(fwi_category)
    i += 1 if ndmi_dry_pct >= DRY_PCT else -1 if ndmi_dry_pct <= WET_PCT else 0
    return CLASSES[min(3, max(0, i))]


def main():
    rng = random.Random(42)
    fwi = list(csv.DictReader((DATA / "fwi_synthetic.csv").open(encoding="utf-8")))
    s2_by_month = defaultdict(list)
    for r in csv.DictReader((DATA / "s2_indices.csv").open(encoding="utf-8")):
        s2_by_month[int(r["date"][5:7])].append(r)

    rows = []
    for r in fwi:
        sats = s2_by_month.get(int(r["month"]))
        if not sats:
            continue
        s = rng.choice(sats)
        merged = {**r, **{c: s[c] for c in S2_COLS}}
        merged["label"] = label(r["fwi_category"], float(s["ndmi_dry_pct"]))
        rows.append(merged)

    by_class = defaultdict(list)
    for r in rows:
        by_class[r["label"]].append(r)
    n = min(len(by_class[c]) for c in CLASSES)
    out = [r for c in CLASSES for r in rng.sample(by_class[c], n)]
    rng.shuffle(out)

    assert all(c in s2_by_month for c in {int(r["month"]) for r in out}), "ada bulan tanpa citra"
    assert Counter(r["label"] for r in out) == {c: n for c in CLASSES}
    with OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0]))
        w.writeheader()
        w.writerows(out)
    print(f"FWI {len(fwi)} -> bulan bercitra {len(rows)} -> seimbang {len(out)} ({n}/kelas) -> {OUT}")
    print("Label sebelum diseimbangkan:", dict(Counter(r["label"] for r in rows)))


if __name__ == "__main__":
    main()
