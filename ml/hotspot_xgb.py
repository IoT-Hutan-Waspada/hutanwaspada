"""Pipeline klasifikasi hotspot: cuaca (input FWI) + citra Sentinel-2 terbaru -> XGBoost.

Dipakai fwi_service.py. Fitur & urutan dibaca dari models/xgb_hotspot.meta.json,
NDVI/NDMI dari data/s2_indices.csv (citra terbaru yang tidak lebih tua dari MAX_AGE_DAYS).
"""
import csv
import json
from datetime import date
from pathlib import Path

import xgboost as xgb

HERE = Path(__file__).resolve().parent
MODEL = HERE / "models" / "xgb_hotspot.json"
META = HERE / "models" / "xgb_hotspot.meta.json"
S2_CSV = HERE / "data" / "s2_indices.csv"
# shortcut: satu area satelit untuk semua node; pilih per area (areas.json node_ids) bila node > 1 area
MAX_AGE_DAYS = 30


class Classifier:
    def __init__(self, model=MODEL, meta=META, s2_csv=S2_CSV):
        self.meta = json.loads(Path(meta).read_text(encoding="utf-8"))
        self.booster = xgb.Booster()
        self.booster.load_model(str(model))
        self.s2 = sorted(csv.DictReader(Path(s2_csv).open(encoding="utf-8")), key=lambda r: r["date"])

    def latest_s2(self, today):
        past = [r for r in self.s2 if r["date"] <= today.isoformat()]
        if not past:
            raise LookupError("Belum ada citra satelit sebelum tanggal ini")
        row = past[-1]
        age = (today - date.fromisoformat(row["date"])).days
        if age > MAX_AGE_DAYS:
            raise LookupError(f"Citra satelit terbaru ({row['date']}) sudah {age} hari, batas {MAX_AGE_DAYS} hari")
        return row

    def classify(self, weather, today=None, s2=None):
        """weather: dict input FWI (temperature, humidity, ..., month). Kembalikan kelas + peluang.
        s2: NDVI/NDMI manual (simulasi) {ndvi_mean, ndmi_mean, ndmi_dry_pct, date}; None = citra terbaru."""
        s2 = s2 or self.latest_s2(today or date.today())
        x = {**weather, **{k: float(s2[k]) for k in ("ndvi_mean", "ndmi_mean", "ndmi_dry_pct")}}
        feats = self.meta["features"]
        proba = self.booster.predict(xgb.DMatrix([[float(x[f]) for f in feats]], feature_names=feats))[0]
        i = int(proba.argmax())
        return {"label": self.meta["classes"][i], "confidence": float(proba[i]),
                "proba": {c: round(float(p), 4) for c, p in zip(self.meta["classes"], proba)},
                "satellite_date": s2["date"], "ndvi": x["ndvi_mean"], "ndmi": x["ndmi_mean"],
                "ndmi_dry_pct": x["ndmi_dry_pct"]}
