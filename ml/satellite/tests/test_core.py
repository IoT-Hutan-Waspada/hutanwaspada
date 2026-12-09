import json
from datetime import date
from pathlib import Path

import pytest

from areas import Area, load_areas
from rows import COLUMNS, to_rows, write_csv
from s2_indices import main, parse_args

HERE = Path(__file__).resolve().parents[1]


def test_load_default_areas():
    assert load_areas(HERE / "areas.json") == [Area("baluran_uji_1", "TN Baluran - Area Pengujian 1",
        (114.383040, -7.926090, 114.392110, -7.917110), ("NODE-02",))]


@pytest.mark.parametrize("bbox", [[114.39, -7.93, 114.38, -7.92], [114.38, -7.91, 114.39, -7.92],
                                  [190, -7.93, 191, -7.92], [114.38, -7.93, 114.39]])
def test_invalid_bbox_names_area(tmp_path, bbox):
    p = tmp_path / "a.json"
    p.write_text(json.dumps([{"id": "x1", "name": "X", "bbox": bbox, "node_ids": []}]))
    with pytest.raises(ValueError, match="x1"):
        load_areas(p)


def test_duplicate_id_rejected(tmp_path):
    a = {"id": "dup", "name": "D", "bbox": [114.38, -7.93, 114.39, -7.92], "node_ids": []}
    p = tmp_path / "a.json"
    p.write_text(json.dumps([a, a]))
    with pytest.raises(ValueError, match="dup"):
        load_areas(p)


def test_to_rows_converts_and_rounds():
    stats = [{"date": "2026-11-15", "ndvi_mean": 0.712345, "ndmi_mean": -0.031234,
              "dry_frac": 0.5512, "valid_frac": 0.92, "cloud_frac": 0.05}]
    assert to_rows("baluran_uji_1", stats) == [{"area_id": "baluran_uji_1", "date": "2026-11-15",
        "ndvi_mean": 0.7123, "ndmi_mean": -0.0312, "ndmi_dry_pct": 55.12,
        "valid_pct": 92.0, "cloud_pct": 5.0}]


def test_to_rows_drops_cloud_above_limit():
    s = lambda c: {"date": "2026-07-28", "ndvi_mean": 0.6, "ndmi_mean": 0.1,
                   "dry_frac": 0.2, "valid_frac": 0.5, "cloud_frac": c}
    assert to_rows("a", [s(0.2)]) != []          # tepat 20% masih diterima
    assert to_rows("a", [s(0.2001)]) == []
    assert to_rows("a", [s(0.5)], max_cloud_pct=60) != []


def test_to_rows_drops_no_valid_pixels():
    stats = [{"date": "2026-06-01", "ndvi_mean": None, "ndmi_mean": None, "dry_frac": None, "valid_frac": 0.0},
             {"date": "2026-06-06", "ndvi_mean": 0.3, "ndmi_mean": 0.1, "dry_frac": 0.0, "valid_frac": None}]
    assert to_rows("a", stats) == []


def test_to_rows_sorted_by_date():
    s = lambda d: {"date": d, "ndvi_mean": 0.3, "ndmi_mean": 0.1, "dry_frac": 0.0, "valid_frac": 1.0}
    assert [r["date"] for r in to_rows("a", [s("2026-07-02"), s("2026-05-10")])] == ["2026-05-10", "2026-07-02"]


def test_write_csv_empty_writes_header(tmp_path):
    p = tmp_path / "sub" / "out.csv"
    write_csv(p, [])
    assert p.read_text().splitlines() == [",".join(COLUMNS)]


def test_write_csv_overwrites(tmp_path):
    p = tmp_path / "out.csv"
    row = {"area_id": "a", "date": "2026-05-10", "ndvi_mean": 0.3, "ndmi_mean": 0.1,
           "ndmi_dry_pct": 0.0, "valid_pct": 100.0, "cloud_pct": 0.0}
    write_csv(p, [row]); write_csv(p, [row])
    assert len(p.read_text().splitlines()) == 2


def test_parse_args_defaults():
    a = parse_args([])
    assert (a.start, a.end) == (date(2026, 5, 9), date(2026, 12, 9))
    assert a.max_cloud == 20.0
    assert a.out.name == "s2_indices.csv" and a.out.parent.name == "data"


def test_parse_args_rejects_end_before_start():
    with pytest.raises(SystemExit) as e:
        parse_args(["--start", "2026-12-09", "--end", "2026-05-09"])
    assert e.value.code == 2


def test_parse_args_rejects_bad_date():
    with pytest.raises(SystemExit):
        parse_args(["--start", "09-05-2026"])


def test_missing_project_exits_2(monkeypatch, capsys):
    monkeypatch.delenv("EE_PROJECT", raising=False)
    assert main([]) == 2
    assert "EE_PROJECT" in capsys.readouterr().err
