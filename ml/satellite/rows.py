"""Ubah ringkasan mentah dari GEE menjadi baris CSV."""
import csv
from pathlib import Path

COLUMNS = ["area_id", "date", "ndvi_mean", "ndmi_mean", "ndmi_dry_pct", "valid_pct", "cloud_pct"]
MAX_CLOUD_PCT = 20.0


def to_rows(area_id: str, stats: list[dict], max_cloud_pct: float = MAX_CLOUD_PCT) -> list[dict]:
    rows = []
    for s in stats:
        # tanggal tanpa piksel valid (awan penuh) dibuang, tidak diisi tebakan
        if not s.get("valid_frac") or s.get("ndvi_mean") is None or s.get("ndmi_mean") is None:
            continue
        cloud_pct = round((s.get("cloud_frac") or 0) * 100, 2)
        if cloud_pct > max_cloud_pct:  # area terlalu berawan
            continue
        rows.append({
            "area_id": area_id,
            "date": s["date"],
            "ndvi_mean": round(s["ndvi_mean"], 4),
            "ndmi_mean": round(s["ndmi_mean"], 4),
            "ndmi_dry_pct": round((s.get("dry_frac") or 0) * 100, 2),
            "valid_pct": round(s["valid_frac"] * 100, 2),
            "cloud_pct": cloud_pct,
        })
    return sorted(rows, key=lambda r: r["date"])


def write_csv(path: Path, rows: list[dict]) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
