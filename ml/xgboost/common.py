"""Definisi bersama untuk pelatihan dan layanan XGBoost.

Urutan FEATURES dan CLASSES WAJIB sama antara train_xgboost.py dan xgb_service.py.
"""
FEATURES = ["FFMC", "DMC", "DC", "ISI", "BUI", "FWI", "NDVI", "NDMI"]
CLASSES = ["RENDAH", "SEDANG", "TINGGI", "SANGAT TINGGI"]   # indeks 0..3 = label numerik XGBoost
MODEL_FILE = "xgb_risk_model.json"
META_FILE = "xgb_risk_meta.json"
