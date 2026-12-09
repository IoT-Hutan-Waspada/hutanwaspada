"""Tarik rata-rata NDVI/NDMI Sentinel-2 per area per tanggal ke CSV.

Contoh: python ml/satellite/s2_indices.py --start 2026-05-09 --end 2026-12-09
Butuh: 'earthengine authenticate' sekali dan env EE_PROJECT=<id project Google Cloud>.
"""
import argparse
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from areas import load_areas  # noqa: E402
from rows import MAX_CLOUD_PCT, to_rows, write_csv  # noqa: E402

HERE = Path(__file__).resolve().parent


def parse_args(argv: list[str]) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Tarik NDVI/NDMI Sentinel-2 dari Google Earth Engine")
    p.add_argument("--start", type=date.fromisoformat, default=date(2026, 5, 9), help="YYYY-MM-DD (inklusif)")
    p.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 9), help="YYYY-MM-DD (inklusif)")
    p.add_argument("--max-cloud", type=float, default=MAX_CLOUD_PCT,
                   help="maks. %% awan di dalam area (default 20)")
    p.add_argument("--areas", type=Path, default=HERE / "areas.json")
    p.add_argument("--out", type=Path, default=HERE.parent / "data" / "s2_indices.csv")
    a = p.parse_args(argv)
    if a.end < a.start:
        p.error("--end tidak boleh sebelum --start")
    return a


def main(argv: list[str] | None = None) -> int:
    a = parse_args(sys.argv[1:] if argv is None else argv)
    project = os.environ.get("EE_PROJECT", "").strip()
    if not project:
        print("EE_PROJECT belum diisi. Jalankan 'earthengine authenticate' sekali, "
              "lalu set EE_PROJECT=<id project Google Cloud>.", file=sys.stderr)
        return 2
    import ee
    import gee
    try:
        gee.init(project)
        rows = []
        for area in load_areas(a.areas):
            print(f"Menarik {area.id} {a.start}..{a.end} ...")
            rows += to_rows(area.id, gee.area_stats(area, a.start, a.end), a.max_cloud)
    except ee.EEException as e:
        print(f"Earth Engine menolak permintaan: {e}", file=sys.stderr)
        return 2
    write_csv(a.out, rows)
    print(f"{len(rows)} baris ditulis ke {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
