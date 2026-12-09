"""Peta heatmap (folium) dari klasifikasi hotspot XGBoost per node."""
import html
import json
from pathlib import Path

import folium
from folium.plugins import HeatMap

AREAS = Path(__file__).resolve().parent / "satellite" / "areas.json"
CLASSES = ["RENDAH", "SEDANG", "TINGGI", "SANGAT TINGGI"]
WEIGHT = {c: (i + 1) / 4 for i, c in enumerate(CLASSES)}
COLOR = {"RENDAH": "#187A4A", "SEDANG": "#866300", "TINGGI": "#B04A0C", "SANGAT TINGGI": "#C02A22"}  # skala risiko tunggal (1.md bagian 4.3)


def render(points, areas_file=AREAS):
    """points: [{nodeId, hotspot, confidence?, source?}] -> dokumen HTML peta."""
    areas = json.loads(Path(areas_file).read_text(encoding="utf-8"))
    locs = {k: v for a in areas for k, v in a.get("node_locations", {}).items()}
    w, s, e, n = areas[0]["bbox"]
    m = folium.Map(location=[(s + n) / 2, (w + e) / 2], zoom_start=16, tiles=None)
    folium.TileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
                     attr="Esri World Imagery", name="Citra satelit").add_to(m)
    for a in areas:
        aw, as_, ae, an = a["bbox"]
        # sama dengan ROI GEE: ee.Geometry.Rectangle([barat, selatan, timur, utara]), garis merah
        folium.Rectangle([[as_, aw], [an, ae]], color="red", weight=3, fill=False,
                         tooltip=f'{a["name"]} · {aw:.6f}, {as_:.6f} s.d. {ae:.6f}, {an:.6f}').add_to(m)
    m.fit_bounds([[s, w], [n, e]], padding=(20, 20))

    heat = []
    for p in points:
        loc, cls = locs.get(p.get("nodeId")), p.get("hotspot")
        if loc is None or cls not in WEIGHT:
            continue  # node tanpa koordinat / tanpa kelas tidak digambar
        heat.append([loc[0], loc[1], WEIGHT[cls]])
        conf = p.get("confidence")
        label = f"{p['nodeId']}: {cls}" + (f" ({conf * 100:.0f}%)" if isinstance(conf, (int, float)) else "")
        folium.CircleMarker(loc, radius=7, color=COLOR[cls], fill=True, fill_opacity=0.9,
                            tooltip=html.escape(label + f" · {p.get('source') or '-'}")).add_to(m)
    if heat:
        HeatMap(heat, min_opacity=0.35, radius=60, blur=40, max=1.0,  # skala tetap: 1 titik RENDAH tidak tampil merah
                gradient={0.25: COLOR["RENDAH"], 0.5: COLOR["SEDANG"], 0.75: COLOR["TINGGI"], 1.0: COLOR["SANGAT TINGGI"]}
                ).add_to(m)
    return m.get_root().render()


if __name__ == "__main__":  # self-check
    out = render([{"nodeId": "NODE-02", "hotspot": "SANGAT TINGGI", "confidence": 0.99, "source": "XGBoost"},
                  {"nodeId": "TIDAK-ADA", "hotspot": "TINGGI"}, {"nodeId": "NODE-02", "hotspot": "<x>"}])
    assert "NODE-02: SANGAT TINGGI (99%)" in out and "TIDAK-ADA" not in out and "<x>" not in out
    assert "World_Imagery" in out and "HeatMap" in out or "heatLayer" in out
    print("ok", len(out), "byte")
