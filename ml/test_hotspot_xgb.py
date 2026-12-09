from datetime import date

import pytest

from hotspot_xgb import Classifier

W = {"temperature": 34, "humidity": 40, "wind_speed": 20, "rainfall": 0, "ffmc_sebelumnya": 88,
     "dmc_sebelumnya": 60, "dc_sebelumnya": 400, "month": 10, "latitude": -7.92}
c = Classifier()


def test_pakai_citra_terbaru_sebelum_tanggal():
    assert c.latest_s2(date(2026, 10, 9))["date"] == "2026-10-08"


def test_citra_terlalu_tua_ditolak():
    with pytest.raises(LookupError, match="hari"):
        c.latest_s2(date(2027, 3, 1))


def test_tidak_ada_citra_sebelumnya():
    with pytest.raises(LookupError):
        c.latest_s2(date(2026, 1, 1))


def test_ndvi_ndmi_manual_menggantikan_citra():
    r = c.classify(W, date(2026, 6, 9), s2={"ndvi_mean": 0.38, "ndmi_mean": -0.01, "ndmi_dry_pct": 66, "date": "manual"})
    assert r["satellite_date"] == "manual" and r["ndmi_dry_pct"] == 66


def test_klasifikasi_kering_dan_basah():
    kering = c.classify(W, date(2026, 10, 9))
    assert kering["label"] == "SANGAT TINGGI" and kering["satellite_date"] == "2026-10-08"
    assert abs(sum(kering["proba"].values()) - 1) < 1e-3
    basah = c.classify({**W, "temperature": 24, "humidity": 95, "wind_speed": 2, "rainfall": 30,
                        "ffmc_sebelumnya": 40, "dmc_sebelumnya": 5, "dc_sebelumnya": 20, "month": 6},
                       date(2026, 6, 9))
    assert basah["label"] == "RENDAH"
