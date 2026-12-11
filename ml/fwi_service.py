import math
import os
import pickle
import sys
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

import heatmap
from hotspot_xgb import Classifier

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = Path(os.getenv("FWI_MODEL_PATH", BASE_DIR / "fwi_model.pkl"))
app = FastAPI(title="HutanWaspada FWI Service", version="1.0.0")
model = None
model_error = None
classifier = None
classifier_error = None

class FWIInput(BaseModel):
    temperature: float = Field(..., ge=-40, le=60)
    humidity: float = Field(..., ge=0, le=100)
    wind_speed: float = Field(..., ge=0, le=300, description="km/jam")
    rainfall: float = Field(..., ge=0, le=1000, description="mm/24 jam")
    ffmc_sebelumnya: float = Field(..., ge=0, le=101)
    dmc_sebelumnya: float = Field(..., ge=0)
    dc_sebelumnya: float = Field(..., ge=0)
    latitude: float = Field(..., ge=-90, le=90)
    month: int = Field(..., ge=1, le=12)
    # opsional (simulasi manual); kosong = citra Sentinel-2 terbaru
    ndvi_mean: float | None = Field(None, ge=-1, le=1)
    ndmi_mean: float | None = Field(None, ge=-1, le=1)
    ndmi_dry_pct: float | None = Field(None, ge=0, le=100)
    skip_xgb: bool = False  # telemetri rutin: hanya FWI, klasifikasi dihitung saat diminta

S2_KEYS = ("ndvi_mean", "ndmi_mean", "ndmi_dry_pct")

# fwi_model.pkl dibuat dengan cloudpickle di Python 3.13. Bytecode fungsi di
# dalamnya hanya valid untuk versi itu; versi lain bisa crash (access violation).
REQUIRED_PY = (3, 13)

def load_model():
    global model, model_error
    if sys.version_info[:2] != REQUIRED_PY:
        model = None
        model_error = (f"fwi_model.pkl butuh Python {REQUIRED_PY[0]}.{REQUIRED_PY[1]}, "
                       f"layanan berjalan di {sys.version_info[0]}.{sys.version_info[1]}")
        return
    try:
        # File ini adalah artefak pickle yang diberikan pemilik proyek.
        # Jangan memuat file pickle dari sumber yang tidak dipercaya.
        with MODEL_PATH.open("rb") as file:
            model = pickle.load(file)
        if not callable(model):
            raise TypeError("Isi fwi_model.pkl bukan fungsi yang dapat dipanggil")
        model_error = None
    except Exception as exc:
        model = None
        model_error = str(exc)

def load_classifier():
    global classifier, classifier_error
    try:
        classifier, classifier_error = Classifier(), None
    except Exception as exc:
        classifier, classifier_error = None, f"Model XGBoost gagal dimuat: {exc}"

@app.on_event("startup")
def startup():
    load_model()
    load_classifier()

@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": callable(model), "model_path": str(MODEL_PATH), "error": model_error,
            "xgb_loaded": classifier is not None, "xgb_error": classifier_error}

class HeatPoint(BaseModel):
    nodeId: str = Field(..., max_length=32)
    hotspot: str | None = None
    confidence: float | None = Field(None, ge=0, le=1)
    source: str | None = Field(None, max_length=16)
    fireState: str | None = Field(None, max_length=16)

class HeatmapInput(BaseModel):
    points: list[HeatPoint] = Field(default_factory=list, max_length=100)

@app.post("/heatmap", response_class=HTMLResponse)
def heatmap_view(payload: HeatmapInput):
    return heatmap.render([p.model_dump() for p in payload.points])

@app.post("/predict")
def predict(payload: FWIInput):
    if not callable(model):
        raise HTTPException(status_code=503, detail=f"Model FWI belum siap: {model_error or 'model tidak ditemukan'}")
    try:
        manual = [getattr(payload, k) for k in S2_KEYS]
        if any(v is not None for v in manual) and None in manual:
            raise HTTPException(status_code=422, detail="NDVI, NDMI dan % piksel kering harus diisi semua, atau kosongkan semua")
        result = model(
            temperature=payload.temperature,
            humidity=payload.humidity,
            wind_speed=payload.wind_speed,
            rainfall=payload.rainfall,
            ffmc_sebelumnya=payload.ffmc_sebelumnya,
            dmc_sebelumnya=payload.dmc_sebelumnya,
            dc_sebelumnya=payload.dc_sebelumnya,
            latitude=payload.latitude,
            month=payload.month,
        )
        values = {key: float(value) for key, value in result.items()}
        if not all(math.isfinite(value) for value in values.values()):
            raise ValueError("Model menghasilkan nilai yang tidak valid")
        fwi = values.get("FWI")
        if fwi is None:
            raise ValueError("Output model tidak memiliki kolom FWI")
        if fwi <= 1:
            category, color = "Rendah", "biru"
        elif fwi <= 6:
            category, color = "Sedang", "hijau"
        elif fwi <= 13:
            category, color = "Tinggi", "kuning"
        else:
            category, color = "Sangat Tinggi", "merah"
        # klasifikasi hotspot XGBoost; bila gagal, FWI tetap dikembalikan beserta alasannya
        xgb_result, xgb_error = None, classifier_error
        if classifier is not None and not payload.skip_xgb:
            try:
                weather = payload.model_dump(exclude={*S2_KEYS, "skip_xgb"})
                s2 = {**dict(zip(S2_KEYS, manual)), "date": "manual"} if manual[0] is not None else None
                xgb_result = classifier.classify(weather, s2=s2)
            except Exception as exc:  # FWI tetap dikembalikan walau XGBoost gagal
                xgb_error = str(exc)
        return {"ok": True, "source": "fwi_model.pkl", "components": values, "fwi": fwi, "category": category,
                "color": color, "xgb": xgb_result, "xgb_error": xgb_error}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Perhitungan FWI gagal: {exc}") from exc
