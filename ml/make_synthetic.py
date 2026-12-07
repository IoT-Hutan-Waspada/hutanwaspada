"""HANYA untuk menguji pipeline. Data SINTETIS, label dari aturan sederhana -- BUKAN data lapangan.
Jangan dipakai sebagai model produksi."""
import numpy as np, pandas as pd, sys
rng = np.random.default_rng(1)
rows = []
for node in ["NODE-01", "NODE-02"]:
    t, h = 29.0, 70.0
    for i in range(1500):
        t = float(np.clip(t + rng.normal(0, .8) + (31 - t) * .02 + (3 if rng.random() < .01 else 0), 24, 50))
        h = float(np.clip(h + rng.normal(0, 2) + (60 - h) * .03 - (t - 33) * .1, 20, 95))
        lab = "SANGAT TINGGI" if t > 40 and h < 38 else "TINGGI" if t > 36 and h < 48 else "SEDANG" if t > 32 and h < 62 else "RENDAH"
        rows.append((str(pd.Timestamp("2026-12-07") + pd.Timedelta(seconds=10 * i)), node, round(t, 1), round(h), lab))
pd.DataFrame(rows, columns=["timestamp", "nodeId", "temperature", "humidity", "label"]).to_csv(sys.argv[1], index=False)
