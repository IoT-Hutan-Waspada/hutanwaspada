import math
import os
import pickle
from pathlib import Path

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = Path(os.getenv("FWI_MODEL_PATH", BASE_DIR / "fwi_model.pkl"))
app = FastAPI(title="HutanWaspada FWI Service", version="1.0.0")
model = None
model_error = None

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

def load_model():
    global model, model_error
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

@app.on_event("startup")
def startup():
    load_model()

@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": callable(model), "model_path": str(MODEL_PATH), "error": model_error}

@app.post("/predict")
def predict(payload: FWIInput):
    if not callable(model):
        raise HTTPException(status_code=503, detail=f"Model FWI belum siap: {model_error or 'model tidak ditemukan'}")
    try:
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
        return {"ok": True, "source": "fwi_model.pkl", "components": values, "fwi": fwi, "category": category, "color": color}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Perhitungan FWI gagal: {exc}") from exc
