"""Latih Random Forest dari data DHT22 berlabel, ekspor ke backend/src/model.json.
Pemakaian: python train.py data.csv [../backend/src/model.json]
CSV: timestamp,nodeId,temperature,humidity,label  (urut waktu per node)
"""
import sys, json, math
import numpy as np, pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report, confusion_matrix

CLASSES = ["RENDAH", "SEDANG", "TINGGI", "SANGAT TINGGI"]
FEATURES = ["temperature", "humidity", "vpd", "temp_delta"]

def vpd(t, rh):
    return 0.6108 * np.exp(17.27 * t / (t + 237.3)) * (1 - rh / 100.0)

def build(df):
    df = df.sort_values(["nodeId", "timestamp"]).copy()
    df["vpd"] = vpd(df.temperature, df.humidity)
    df["temp_delta"] = df.groupby("nodeId").temperature.diff().fillna(0.0)
    return df

def export(rf, path):
    trees = []
    for est in rf.estimators_:
        t = est.tree_
        trees.append({
            "left": t.children_left.tolist(), "right": t.children_right.tolist(),
            "feature": t.feature.tolist(), "threshold": t.threshold.tolist(),
            "value": (t.value[:, 0, :] / t.value[:, 0, :].sum(axis=1, keepdims=True)).round(5).tolist(),
        })
    # kelas yang tidak ada di data dipetakan ke indeks CLASSES
    idx = [CLASSES.index(c) for c in rf.classes_]
    json.dump({"version": 1, "features": FEATURES, "classes": CLASSES, "classIndex": idx, "trees": trees},
              open(path, "w"))

if __name__ == "__main__":
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else "../backend/src/model.json"
    df = pd.read_csv(src)
    bad = set(df.label) - set(CLASSES)
    if bad: sys.exit(f"Label tidak dikenal: {bad}")
    df = build(df.dropna(subset=["temperature", "humidity", "label"]))
    X, y = df[FEATURES].values, df.label.values
    # split tanpa mengacak antar-waktu terlalu agresif: stratified, tetapi laporkan batasannya
    Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.25, stratify=y, random_state=42)
    rf = RandomForestClassifier(n_estimators=40, max_depth=7, min_samples_leaf=3,
                                class_weight="balanced", random_state=42).fit(Xtr, ytr)
    pred = rf.predict(Xte)
    print(classification_report(yte, pred, zero_division=0))
    print(confusion_matrix(yte, pred, labels=CLASSES))
    rf_full = RandomForestClassifier(n_estimators=40, max_depth=7, min_samples_leaf=3,
                                     class_weight="balanced", random_state=42).fit(X, y)
    export(rf_full, out)
    print("Model diekspor ke", out)
