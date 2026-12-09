"""HANYA UNTUK UJI ALUR (pipeline). Data sintetis, BUKAN data lapangan.

Membuat data_synthetic_TEST.csv agar train_xgboost.py dan xgb_service.py bisa dicoba
sebelum data asli ada. Jangan memakai model hasilnya untuk keputusan sebenarnya.
"""
import numpy as np
import pandas as pd

rng = np.random.default_rng(0)
n = 800
FFMC = rng.uniform(50, 99, n); DMC = rng.uniform(5, 200, n); DC = rng.uniform(50, 800, n)
ISI = np.clip((FFMC - 60) / 4 + rng.normal(0, 1, n), 0, None)
BUI = np.clip(0.6 * DMC + 0.2 * DC / 4 + rng.normal(0, 3, n), 0, None)
FWI = np.clip(0.5 * ISI + 0.12 * BUI + rng.normal(0, 1, n), 0, None)
NDVI = rng.uniform(0.1, 0.9, n); NDMI = rng.uniform(-0.4, 0.5, n)
score = FWI / 20 + (0.5 - NDMI) * 0.8 + (0.6 - NDVI) * 0.3
label = np.select([score < 0.45, score < 0.8, score < 1.15], ["RENDAH", "SEDANG", "TINGGI"], "SANGAT TINGGI")
pd.DataFrame(dict(FFMC=FFMC, DMC=DMC, DC=DC, ISI=ISI, BUI=BUI, FWI=FWI, NDVI=NDVI, NDMI=NDMI, label=label)).round(4).to_csv("data_synthetic_TEST.csv", index=False)
print("Dibuat data_synthetic_TEST.csv (SINTETIS)")
