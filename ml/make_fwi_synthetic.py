"""Data FWI sintetis untuk latihan XGBoost (BUKAN data lapangan).

Input cuaca diacak dalam rentang wajar Baluran, FWI dihitung dengan fwi_model.pkl yang sama
dengan layanan FWI, lalu diambil seimbang 250 baris per kategori agar tidak bias kelas.
Jalankan dengan Python 3.13:  ml/.venv/Scripts/python ml/make_fwi_synthetic.py
"""
import csv
import pickle
import random
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PER_CLASS = 5000
OUT = HERE / "data" / "fwi_synthetic.csv"
CLASSES = ["RENDAH", "SEDANG", "TINGGI", "SANGAT TINGGI"]


def category(fwi):  # batas sama dengan fwi_service.py dan backend
    return "RENDAH" if fwi <= 1 else "SEDANG" if fwi <= 6 else "TINGGI" if fwi <= 13 else "SANGAT TINGGI"


def sample(rng):
    return {
        "temperature": round(rng.uniform(22, 38), 1),
        "humidity": round(rng.uniform(25, 95), 1),
        "wind_speed": round(rng.uniform(0, 40), 1),
        "rainfall": 0.0 if rng.random() < 0.6 else round(rng.uniform(0.1, 40), 1),
        "ffmc_sebelumnya": round(rng.uniform(30, 96), 1),
        "dmc_sebelumnya": round(rng.uniform(0, 150), 1),
        "dc_sebelumnya": round(rng.uniform(0, 800), 1),
        "latitude": round(rng.uniform(-7.926090, -7.917110), 6),
        "month": rng.randint(1, 12),
    }


def main():
    hitung_fwi = pickle.load((HERE / "fwi_model.pkl").open("rb"))  # artefak proyek tepercaya
    rng = random.Random(42)  # tetap, agar hasil bisa diulang
    buckets = {c: [] for c in CLASSES}
    tries = 0
    while any(len(b) < PER_CLASS for b in buckets.values()):
        tries += 1
        if tries > 200_000:
            sys.exit(f"Gagal menyeimbangkan kelas: {[len(b) for b in buckets.values()]}")
        x = sample(rng)
        comp = {k: float(v) for k, v in hitung_fwi(**x).items()}
        cat = category(comp["FWI"])
        if len(buckets[cat]) < PER_CLASS:
            buckets[cat].append({**x, **{k.lower(): round(v, 4) for k, v in comp.items()},
                                 "fwi_category": cat, "synthetic": 1})

    rows = [r for c in CLASSES for r in buckets[c]]
    rng.shuffle(rows)
    assert len(rows) == PER_CLASS * 4 and all(category(r["fwi"]) == r["fwi_category"] for r in rows)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)} baris ({PER_CLASS}/kelas) dari {tries} percobaan -> {OUT}")


if __name__ == "__main__":
    main()
