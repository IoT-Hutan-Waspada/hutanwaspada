"""Latih XGBoost untuk 4 kelas risiko dari FWI (+ komponennya), NDVI, dan NDMI.

Pemakaian:
    python train_xgboost.py data_lapangan.csv

CSV wajib punya kolom: FFMC,DMC,DC,ISI,BUI,FWI,NDVI,NDMI,label
label = RENDAH | SEDANG | TINGGI | SANGAT TINGGI (huruf besar/kecil bebas).
Keluaran: xgb_risk_model.json dan xgb_risk_meta.json (di folder ini).
"""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import StratifiedKFold, train_test_split
from xgboost import XGBClassifier

from common import CLASSES, FEATURES, META_FILE, MODEL_FILE

HERE = Path(__file__).resolve().parent


def load(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = [c for c in FEATURES + ["label"] if c not in df.columns]
    if missing:
        sys.exit(f"Kolom CSV kurang: {missing}. Kolom wajib: {FEATURES + ['label']}")
    df["label"] = df["label"].astype(str).str.strip().str.upper()
    bad = sorted(set(df["label"]) - set(CLASSES))
    if bad:
        sys.exit(f"Label tidak dikenal: {bad}. Gunakan: {CLASSES}")
    before = len(df)
    df = df.dropna(subset=FEATURES + ["label"]).reset_index(drop=True)
    if len(df) < before:
        print(f"Membuang {before - len(df)} baris yang punya nilai kosong.")
    counts = df["label"].value_counts().reindex(CLASSES).fillna(0).astype(int)
    print("Jumlah data per kelas:\n" + counts.to_string())
    if (counts < 5).any():
        sys.exit("Setiap kelas butuh minimal 5 baris (idealnya jauh lebih banyak) agar bisa dibagi latih/uji.")
    return df


def make_model() -> XGBClassifier:
    return XGBClassifier(
        objective="multi:softprob", num_class=len(CLASSES),
        n_estimators=300, max_depth=4, learning_rate=0.05,
        subsample=0.9, colsample_bytree=0.9, eval_metric="mlogloss",
        random_state=42, n_jobs=1,
    )


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    df = load(src)
    X = df[FEATURES].astype(float).to_numpy()
    y = df["label"].map({c: i for i, c in enumerate(CLASSES)}).to_numpy()

    # Validasi silang berstrata: perkiraan kinerja yang lebih jujur daripada satu kali bagi
    folds = min(5, int(np.bincount(y).min()))
    cv_f1 = []
    if folds >= 2:
        for tr, te in StratifiedKFold(folds, shuffle=True, random_state=42).split(X, y):
            m = make_model().fit(X[tr], y[tr])
            cv_f1.append(f1_score(y[te], m.predict(X[te]), average="macro"))
        print(f"\nCV {folds}-fold macro-F1: {np.mean(cv_f1):.3f} ± {np.std(cv_f1):.3f}")

    Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.2, stratify=y, random_state=42)
    model = make_model().fit(Xtr, ytr)
    pred = model.predict(Xte)
    print(f"\nAkurasi uji: {accuracy_score(yte, pred):.3f}")
    print(classification_report(yte, pred, labels=range(len(CLASSES)), target_names=CLASSES, zero_division=0))
    print("Confusion matrix (baris = benar, kolom = prediksi):\n", confusion_matrix(yte, pred, labels=range(len(CLASSES))))

    # Model akhir dilatih pada seluruh data
    final = make_model().fit(X, y)
    final.save_model(str(HERE / MODEL_FILE))
    meta = {
        "features": FEATURES, "classes": CLASSES,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "data_file": src.name, "rows": int(len(df)),
        "class_counts": {c: int((y == i).sum()) for i, c in enumerate(CLASSES)},
        "holdout_accuracy": float(accuracy_score(yte, pred)),
        "cv_macro_f1_mean": float(np.mean(cv_f1)) if cv_f1 else None,
        "feature_importance": {f: float(v) for f, v in zip(FEATURES, final.feature_importances_)},
    }
    (HERE / META_FILE).write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nTersimpan: {MODEL_FILE}, {META_FILE}")


if __name__ == "__main__":
    main()
