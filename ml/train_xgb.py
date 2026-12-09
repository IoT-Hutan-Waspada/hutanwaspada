"""Latih XGBoost klasifikasi hotspot (RENDAH/SEDANG/TINGGI/SANGAT TINGGI).

Fitur = cuaca mentah (DHT22 + parameter situs) + NDVI/NDMI satelit. Kolom hasil FWI (ffmc..fwi)
TIDAK dipakai: label diturunkan dari kategori FWI, jadi memakainya = bocoran jawaban.

Anti-bocor & anti-overfit:
- Data dibagi per TANGGAL CITRA satelit: tanggal di data uji tidak pernah muncul di data latih.
- Setelan dipilih dengan validasi silang berkelompok (per tanggal) HANYA di data latih;
  data uji dipakai sekali di akhir.
- Early stopping di setiap lipatan; jumlah pohon final = rata-rata titik berhenti.
- Model disimpan hanya bila lolos batas evaluasi, termasuk selisih akurasi latih vs uji.
Jalankan: ml/.venv/Scripts/python ml/train_xgb.py [csv]   (default: data/training_merged.csv)
"""
import csv
import itertools
import json
import sys
from pathlib import Path

import numpy as np
import xgboost as xgb

HERE = Path(__file__).resolve().parent
CLASSES = ["RENDAH", "SEDANG", "TINGGI", "SANGAT TINGGI"]
FEATURES = ["temperature", "humidity", "wind_speed", "rainfall",
            "ffmc_sebelumnya", "dmc_sebelumnya", "dc_sebelumnya", "month",
            "ndvi_mean", "ndmi_mean", "ndmi_dry_pct"]
LABEL, GROUP = "label", "date"
MODEL_DIR = HERE / "models"
TEST_EVERY = 5          # tiap tanggal ke-5 (urut waktu) jadi data uji -> tersebar Mei..Nov
FOLDS = 5
# Model baru hanya disimpan bila evaluasi lolos semua batas ini; kalau tidak, model lama dipertahankan.
MIN_ACCURACY = 0.70
MIN_RECALL_SANGAT_TINGGI = 0.85   # kelas pemicu LED + notifikasi
MIN_RECALL_PER_CLASS = 0.50
MAX_TRAIN_TEST_GAP = 0.05         # akurasi latih - uji; lebih dari ini = menghafal
# Setelan yang menahan hafalan: pohon dangkal, daun minimal besar, penalti kuat.
GRID = {"max_depth": [2, 3], "eta": [0.05], "min_child_weight": [10, 30], "gamma": [0, 1],
        "lambda": [5, 20], "subsample": [0.7]}


def group_split(rows):
    dates = sorted({r[GROUP] for r in rows})
    test_dates = set(dates[TEST_EVERY - 1::TEST_EVERY])
    return [r for r in rows if r[GROUP] not in test_dates], [r for r in rows if r[GROUP] in test_dates]


def xy(rows):
    return (np.array([[float(r[f]) for f in FEATURES] for r in rows]),
            np.array([CLASSES.index(r[LABEL]) for r in rows]))


def dm(rows):
    X, y = xy(rows)
    return xgb.DMatrix(X, label=y, feature_names=FEATURES)


def acc(model, rows):
    X, y = xy(rows)
    return float((model.predict(xgb.DMatrix(X, feature_names=FEATURES)).argmax(1) == y).mean())


def base(p):
    return {**p, "objective": "multi:softprob", "num_class": 4, "eval_metric": "mlogloss",
            "colsample_bytree": 0.8, "seed": 42}


def grouped_cv(train, params):
    dates = sorted({r[GROUP] for r in train})
    scores, gaps, rounds = [], [], []
    for f in range(FOLDS):
        val_dates = set(dates[f::FOLDS])
        tr = [r for r in train if r[GROUP] not in val_dates]
        va = [r for r in train if r[GROUP] in val_dates]
        m = xgb.train(base(params), dm(tr), num_boost_round=2000, evals=[(dm(va), "val")],
                      early_stopping_rounds=50, verbose_eval=False)
        scores.append(acc(m, va))
        gaps.append(acc(m, tr) - scores[-1])
        rounds.append(m.best_iteration + 1)
    return float(np.mean(scores)), float(np.std(scores)), float(np.mean(gaps)), int(np.mean(rounds))


def report(model, test):
    X, y = xy(test)
    pred = model.predict(xgb.DMatrix(X, feature_names=FEATURES)).argmax(1)
    cm = np.zeros((4, 4), dtype=int)
    for t, p in zip(y, pred):
        cm[t, p] += 1
    print("Per kelas (uji):   precision recall")
    for i, c in enumerate(CLASSES):
        prec = cm[i, i] / cm[:, i].sum() if cm[:, i].sum() else 0.0
        print(f"  {c:14}       {prec:.3f}   {cm[i, i] / cm[i].sum():.3f}")
    print("Confusion matrix (baris = asli, kolom = prediksi):")
    print("  " + "  ".join(f"{c[:6]:>6}" for c in CLASSES))
    for i, c in enumerate(CLASSES):
        print(f"  {'  '.join(f'{v:6d}' for v in cm[i])}   {c}")
    return [cm[i, i] / cm[i].sum() for i in range(4)]


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "data" / "training_merged.csv"
    rows = list(csv.DictReader(src.open(encoding="utf-8")))
    train, test = group_split(rows)

    # pemeriksaan kebocoran
    assert not ({r[GROUP] for r in train} & {r[GROUP] for r in test}), "tanggal satelit bocor ke data uji"
    key = lambda r: tuple(r[f] for f in FEATURES)
    assert not ({key(r) for r in train} & {key(r) for r in test}), "baris identik di latih dan uji"
    print(f"Data: {src.name}  latih {len(train)} ({len({r[GROUP] for r in train})} tanggal)  "
          f"uji {len(test)} ({len({r[GROUP] for r in test})} tanggal, tidak dipakai saat memilih setelan)")

    results = []
    for values in itertools.product(*GRID.values()):
        p = dict(zip(GRID, values))
        results.append((p, *grouped_cv(train, p)))
    # akurasi validasi tertinggi di antara setelan yang tidak menghafal; bila tak ada, selisih terkecil
    ok = [r for r in results if r[3] <= MAX_TRAIN_TEST_GAP]
    params, cv_mean, cv_std, cv_gap, rounds = max(ok, key=lambda r: r[1]) if ok else min(results, key=lambda r: r[3])
    print(f"{len(ok)}/{len(results)} setelan lolos selisih latih-validasi <= {MAX_TRAIN_TEST_GAP}")
    print(f"Setelan terpilih (CV {FOLDS}-fold per tanggal): {params}, {rounds} pohon, selisih CV {cv_gap:.3f}")

    model = xgb.train(base(params), dm(train), num_boost_round=rounds)
    train_acc, test_acc = acc(model, train), acc(model, test)
    print(f"Akurasi  latih {train_acc:.3f} | validasi silang {cv_mean:.3f} ± {cv_std:.3f} | uji {test_acc:.3f}")
    recall = report(model, test)
    gain = model.get_score(importance_type="gain")
    total = sum(gain.values()) or 1
    print("Kepentingan fitur:", ", ".join(f"{f} {gain.get(f, 0) / total:.2f}"
                                          for f in sorted(FEATURES, key=lambda f: -gain.get(f, 0))))

    gap = train_acc - test_acc
    gagal = [m for ok, m in [
        (test_acc >= MIN_ACCURACY, f"akurasi uji {test_acc:.3f} < {MIN_ACCURACY}"),
        (recall[3] >= MIN_RECALL_SANGAT_TINGGI, f"recall SANGAT TINGGI {recall[3]:.3f} < {MIN_RECALL_SANGAT_TINGGI}"),
        (min(recall) >= MIN_RECALL_PER_CLASS, f"recall terendah {min(recall):.3f} < {MIN_RECALL_PER_CLASS}"),
        (gap <= MAX_TRAIN_TEST_GAP, f"selisih latih-uji {gap:.3f} > {MAX_TRAIN_TEST_GAP} (menghafal)"),
    ] if not ok]
    if gagal:
        print("Evaluasi BELUM bagus, model TIDAK disimpan (model lama tetap):", "; ".join(gagal))
        sys.exit(1)
    print(f"Evaluasi lolos semua batas (selisih latih-uji {gap:.3f}).")

    MODEL_DIR.mkdir(exist_ok=True)
    model.save_model(MODEL_DIR / "xgb_hotspot.json")
    (MODEL_DIR / "xgb_hotspot.meta.json").write_text(json.dumps({
        "features": FEATURES, "classes": CLASSES, "trained_on": src.name, "synthetic": True,
        "params": params, "rounds": rounds, "train_accuracy": round(train_acc, 4),
        "cv_accuracy": round(cv_mean, 4), "test_accuracy": round(test_acc, 4)}, indent=2), encoding="utf-8")
    print(f"Model disimpan: {MODEL_DIR / 'xgb_hotspot.json'}")


if __name__ == "__main__":
    main()
