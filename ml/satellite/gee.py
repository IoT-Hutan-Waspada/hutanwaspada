"""Kueri Google Earth Engine: NDVI/NDMI Sentinel-2 L2A per tanggal untuk satu area."""
from datetime import date, timedelta

import ee

from areas import Area

COLLECTION = "COPERNICUS/S2_SR_HARMONIZED"
CRS = "EPSG:32750"   # UTM 50S (Baluran); mosaic() menghilangkan proyeksi asli
SCALE = 10


def init(project: str) -> None:
    ee.Initialize(project=project)


def area_stats(area: Area, start: date, end: date) -> list[dict]:
    """Satu ringkasan per tanggal lintasan (UTC); end inklusif."""
    geom = ee.Geometry.Rectangle(list(area.bbox), "EPSG:4326", False)
    coll = (ee.ImageCollection(COLLECTION)
            .filterBounds(geom)
            .filterDate(start.isoformat(), (end + timedelta(days=1)).isoformat()))
    days = (coll.aggregate_array("system:time_start")
            .map(lambda t: ee.Date(t).format("YYYY-MM-dd", "UTC"))
            .distinct())

    def per_day(d):
        d0 = ee.Date.parse("YYYY-MM-dd", d, "UTC")
        img = coll.filterDate(d0, d0.advance(1, "day")).mosaic()
        scl = img.select("SCL")
        valid = scl.eq(4).Or(scl.eq(5))
        ndvi = img.normalizedDifference(["B8", "B4"]).rename("ndvi").updateMask(valid)
        # NDMI = (B8A - B11)/(B8A + B11), sama dengan layer Moisture index Copernicus
        ndmi = img.normalizedDifference(["B8A", "B11"]).rename("ndmi").updateMask(valid)
        dry = ndmi.lt(0).rename("dry")
        vfrac = valid.unmask(0).rename("valid")
        # awan di dalam area: bayangan awan (3), awan sedang/tinggi (8, 9), cirrus (10)
        cloud = scl.eq(3).Or(scl.eq(8)).Or(scl.eq(9)).Or(scl.eq(10)).unmask(0).rename("cloud")
        s = ee.Image.cat([ndvi, ndmi, dry, vfrac, cloud]).reduceRegion(
            reducer=ee.Reducer.mean(), geometry=geom, crs=CRS, scale=SCALE, maxPixels=1e8)
        return ee.Feature(None, {"date": d, "ndvi_mean": s.get("ndvi"), "ndmi_mean": s.get("ndmi"),
                                 "cloud_frac": s.get("cloud"),
                                 "dry_frac": s.get("dry"), "valid_frac": s.get("valid")})

    fc = ee.FeatureCollection(days.map(per_day)).getInfo()
    keys = ("date", "ndvi_mean", "ndmi_mean", "dry_frac", "valid_frac", "cloud_frac")
    return [{k: f["properties"].get(k) for k in keys} for f in fc["features"]]
