"""Daftar area pengamatan satelit (dibaca dari areas.json)."""
import json
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Area:
    id: str
    name: str
    bbox: tuple[float, float, float, float]  # barat, selatan, timur, utara (EPSG:4326)
    node_ids: tuple[str, ...]


def load_areas(path: Path) -> list[Area]:
    areas, seen = [], set()
    for item in json.loads(Path(path).read_text(encoding="utf-8")):
        aid = item.get("id", "?")
        bbox = item.get("bbox")
        if not isinstance(bbox, list) or len(bbox) != 4:
            raise ValueError(f"Area {aid}: bbox harus 4 angka [barat, selatan, timur, utara]")
        w, s, e, n = map(float, bbox)
        if not (-180 <= w < e <= 180):
            raise ValueError(f"Area {aid}: bujur harus -180..180 dengan barat < timur")
        if not (-90 <= s < n <= 90):
            raise ValueError(f"Area {aid}: lintang harus -90..90 dengan selatan < utara")
        if aid in seen:
            raise ValueError(f"Area {aid}: id dipakai lebih dari sekali")
        seen.add(aid)
        areas.append(Area(aid, item.get("name", aid), (w, s, e, n), tuple(item.get("node_ids", []))))
    return areas
