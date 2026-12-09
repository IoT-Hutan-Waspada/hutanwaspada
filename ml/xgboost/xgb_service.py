"""Layanan FastAPI untuk prediksi risiko 4 kelas (XGBoost).

Jalankan dari folder ini:
    uvicorn xgb_service:app --host 127.0.0.1 --port 8002

Sebelum model dilatih /health menampilkan model_loaded=false dan /predict menjawab 503;
backend lalu otomatis memakai kategori FWI saja.
"""
import json
import math
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from xgboost import XGBClassifier

from common import CLASSES, FEATURES, META_FILE, MODEL_FILE

HERE = Path(__file__).resolve().parent
app = FastAPI(title="HutanWaspada XGBoost Risk Service", version="1.0.0")
model = None
meta = None
model_error = None


class RiskInput(BaseModel):
    FFMC: float = Field(..., ge=0, le=101)
    DMC: float = Field(..., ge=0)
    DC: float = Field(..., ge=0)
    ISI: float = Field(..., ge=0)
    BUI: float = Field(..., ge=0)
    FWI: float = Field(..., ge=0)
    NDVI: float = Field(..., ge=-1, le=1)
    NDMI: float = Field(..., ge=-1, le=1)


def load_model():
    global model, meta, model_error
    model, meta = None, None
    path, meta_path = HERE / MODEL_FILE, HERE / META_FILE
    if not path.exists():
        model_error = f"{MODEL_FILE} belum ada. Latih dulu: python train_xgboost.py data.csv"
        return
    try:
        m = XGBClassifier()
        m.load_model(str(path))
        info = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
        if info.get("features") not in (None, FEATURES) or info.get("classes") not in (None, CLASSES):
            raise ValueError("Urutan fitur/kelas pada meta tidak sama dengan common.py; latih ulang model")
        model, meta, model_error = m, info, None
    except Exception as exc:  # noqa: BLE001
        model_error = str(exc)


@app.on_event("startup")
def startup():
    load_model()


@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": model is not None, "error": model_error,
            "features": FEATURES, "classes": CLASSES,
            "trained_at": (meta or {}).get("trained_at"), "rows": (meta or {}).get("rows"),
            "data_file": (meta or {}).get("data_file")}


@app.post("/reload")
def reload_model():
    load_model()
    return health()


@app.post("/predict")
def predict(payload: RiskInput):
    if model is None:
        raise HTTPException(status_code=503, detail=f"Model XGBoost belum siap: {model_error}")
    try:
        row = np.array([[getattr(payload, f) for f in FEATURES]], dtype=float)
        proba = model.predict_proba(row)[0]
        if not np.all(np.isfinite(proba)):
            raise ValueError("Probabilitas tidak valid")
        idx = int(np.argmax(proba))
        return {"ok": True, "source": "xgboost", "risk": CLASSES[idx], "confidence": float(proba[idx]),
                "probabilities": {c: float(p) for c, p in zip(CLASSES, proba)}}
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail=f"Prediksi gagal: {exc}") from exc
