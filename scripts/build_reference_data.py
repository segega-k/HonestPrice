"""Build reference geo data for Tashkent from OpenStreetMap (Overpass API).

Outputs (committed to the repo, used by BOTH backend and ML pipeline):
  data/reference/metro_stations.json  - metro stations with coordinates
  data/reference/districts.geojson    - 12 city districts (+ Yangi Toshkent) as polygons
  data/reference/schools.json         - general-education schools / lyceums (amenity=school)
  data/reference/malls.json           - shopping malls: shop=mall plus objects whose name says it is a mall
                                        (ТЦ / ТРЦ / Mall / Plaza / ЦУМ / savdo markazi ...), see build_malls()
  data/reference/markets.json         - bazaars / markets (amenity=marketplace, named retail areas "базар/рынок")
  data/reference/hospitals.json       - hospitals (amenity/healthcare=hospital) and state polyclinics
  data/reference/roads.geojson        - major roads: trunk / primary / secondary (LineString)

Usage:
  python scripts/build_reference_data.py              # download from Overpass
  python scripts/build_reference_data.py --raw DIR    # reuse raw Overpass JSON saved in DIR
                                                      # (metro_raw.json, d_<relation_id>.json,
                                                      #  poi_school.json, malls_raw.json, markets_raw.json,
                                                      #  hospitals_raw.json,
                                                      #  roads_raw.json)

Data (c) OpenStreetMap contributors, ODbL.
"""
from __future__ import annotations

import argparse
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

OVERPASS = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "reference"

# OSM relation id -> stable district code used across the whole project
DISTRICTS = {
    2448072: "yunusabad",
    5620904: "mirzo_ulugbek",
    1751444: "yashnabad",
    2447634: "mirabad",
    2443769: "yakkasaray",
    2439529: "shaykhantahur",
    2441651: "almazar",
    2441810: "chilanzar",
    2434059: "uchtepa",
    2447546: "sergeli",
    2447560: "bektemir",
    12030887: "yangihayot",
    17389398: "yangi_tashkent",
}


def overpass(query: str, attempts: int = 5) -> dict:
    data = urllib.parse.urlencode({"data": query}).encode()
    for i in range(attempts):
        try:
            req = urllib.request.Request(OVERPASS, data=data, headers={"User-Agent": "HonestPrice-student-project"})
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001 - Overpass mirrors often 504
            print(f"  overpass attempt {i + 1} failed: {e}")
            time.sleep(5 * (i + 1))
    raise RuntimeError("Overpass is unavailable, try later or use --raw")


def load(raw: Path | None, name: str, query: str) -> dict:
    if raw and (raw / name).exists():
        return json.loads((raw / name).read_text(encoding="utf-8"))
    return overpass(query)


def stitch_rings(ways: list[list[tuple[float, float]]]) -> list[list[tuple[float, float]]]:
    """Join OSM way segments into closed rings."""
    ways = [w[:] for w in ways if len(w) >= 2]
    rings = []
    while ways:
        ring = ways.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == ring[-1]:
                    ring += w[1:]
                elif w[-1] == ring[-1]:
                    ring += w[::-1][1:]
                elif w[-1] == ring[0]:
                    ring = w[:-1] + ring
                elif w[0] == ring[0]:
                    ring = w[::-1][:-1] + ring
                else:
                    continue
                ways.pop(i)
                changed = True
                break
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        if len(ring) >= 4:
            rings.append(ring)
    return rings


def build_metro(raw: Path | None) -> None:
    d = load(raw, "metro_raw.json", '[out:json][timeout:80];node["station"="subway"](41.15,69.1,41.45,69.45);out;')
    stations = []
    for el in d["elements"]:
        t = el["tags"]
        stations.append({
            "osm_id": el["id"],
            "name_uz": t.get("name"),
            "name_ru": t.get("name:ru") or t.get("name"),
            "name_en": t.get("name:en") or t.get("name"),
            "lat": round(el["lat"], 6),
            "lon": round(el["lon"], 6),
        })
    stations.sort(key=lambda s: s["name_en"] or "")
    (OUT / "metro_stations.json").write_text(json.dumps(stations, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"metro: {len(stations)} stations")


def build_districts(raw: Path | None) -> None:
    features = []
    for rel_id, code in DISTRICTS.items():
        d = load(raw, f"d_{rel_id}.json", f"[out:json][timeout:100];rel(id:{rel_id});out geom;")
        rel = next(e for e in d["elements"] if e["type"] == "relation")
        outer = [
            [(round(p["lon"], 5), round(p["lat"], 5)) for p in m["geometry"]]
            for m in rel["members"]
            if m["type"] == "way" and m.get("role") in ("outer", "") and m.get("geometry")
        ]
        rings = stitch_rings(outer)
        t = rel["tags"]
        features.append({
            "type": "Feature",
            "properties": {
                "code": code,
                "osm_id": rel_id,
                "name_ru": t.get("name:ru"),
                "name_uz": t.get("name"),
                "name_en": t.get("name:en"),
            },
            "geometry": {"type": "MultiPolygon", "coordinates": [[[list(p) for p in r]] for r in rings]},
        })
        print(f"district {code}: {len(rings)} ring(s), {sum(len(r) for r in rings)} points")
    fc = {"type": "FeatureCollection", "attribution": "(c) OpenStreetMap contributors, ODbL", "features": features}
    (OUT / "districts.geojson").write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")


TASHKENT_AREA = 3602216724  # Overpass area id of relation 2216724 (Toshkent city)

# amenity=school also covers music/art schools and private courses: not what buyers mean by "school nearby"
SCHOOL_EXCLUDE = ("музык", "music", "musiqa", "учебн", "learning", "курс", "o'quv", "o‘quv", "автошкол",
                  "art school", "san'at", "спорт", "sport", "танц", "dance", "language", "english")


def _poi(el: dict) -> tuple[float, float] | None:
    if "lat" in el:
        return el["lat"], el["lon"]
    c = el.get("center")
    return (c["lat"], c["lon"]) if c else None


def build_pois(raw: Path | None, kind: str, osm_filter: str, default_name: str, exclude=()) -> None:
    q = f"[out:json][timeout:160];area(id:{TASHKENT_AREA})->.a;(nwr{osm_filter}(area.a););out center tags;"
    d = load(raw, f"poi_{kind}.json", q)
    out, seen = [], set()
    for el in d["elements"]:
        pos = _poi(el)
        if not pos:
            continue
        t = el.get("tags", {})
        name = t.get("name:ru") or t.get("name") or default_name
        if any(x in name.lower() for x in exclude):
            continue
        key = (round(pos[0], 4), round(pos[1], 4))
        if key in seen:
            continue
        seen.add(key)
        out.append({"osm_id": f"{el['type']}/{el['id']}", "name": name, "lat": round(pos[0], 6), "lon": round(pos[1], 6)})
    out.sort(key=lambda x: (x["name"], x["lat"]))
    (OUT / f"{kind}s.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{kind}s: {len(out)}")


# In OSM, Tashkent malls are tagged inconsistently: department_store, plain building, even marketplace.
# So besides shop=mall we take anything whose NAME clearly says "mall", and drop housing/offices/hotels.
MALL_NAME = re.compile(
    r"(молл|\bmall\b|плаза|plaza|торгов\w*[- ]?(развлекательн\w* )?(центр|комплекс)|\bтрц\b|\bтрк\b|\bтц\b"
    r"|\bцум\b|\bгум\b|универмаг|savdo (markazi|majmua)|shopping)", re.I)
MALL_NAME_EXCLUDE = re.compile(r"(\bжк\b|\bбц\b|бизнес|business|hotel|отел|гостиниц|office|офис|палата)", re.I)
NOT_A_MALL_TAGS = {"building": {"apartments", "residential", "hotel", "office", "construction", "house"},
                   "landuse": {"residential", "construction"}}
MALLS_BBOX = "41.15,69.10,41.45,69.50"


def _in_tashkent(lat: float, lon: float, polygons: list) -> bool:
    def inside(ring):
        c, j = False, len(ring) - 1
        for i in range(len(ring)):
            (xi, yi), (xj, yj) = ring[i][:2], ring[j][:2]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                c = not c
            j = i
        return c
    return any(inside(poly[0]) for poly in polygons)


def _norm(name: str) -> str:
    return re.sub(r"[^a-zа-яё0-9]", "", name.lower().replace("трц", "").replace("тц", "").replace("mall", ""))


def _is_place_level(t: dict) -> bool:
    """A whole mall (building / retail area / bazaar / department store), not a hotel, office, cafe or a single shop
    that merely has "Plaza" or "savdo" in its name."""
    if any(k in t for k in ("tourism", "office", "craft", "healthcare")):
        return False
    if "amenity" in t and t["amenity"] != "marketplace":
        return False
    if "shop" in t and t["shop"] not in ("mall", "department_store"):
        return False
    return any(k in t for k in ("building", "landuse", "shop", "amenity"))


def build_malls(raw: Path | None) -> None:
    b = MALLS_BBOX
    q = (f'[out:json][timeout:170];(nwr["shop"="mall"]({b});nwr["shop"="department_store"]({b});'
         f'nwr["name"~"(mall|молл|plaza|плаза|savdo|торгов|ТРЦ|ТРК|ТЦ|цум|гум|универмаг|shopping)",i]({b});'
         f'nwr["amenity"="marketplace"]({b}););out center tags;')
    d = load(raw, "malls_raw.json", q)
    fc = json.loads((OUT / "districts.geojson").read_text(encoding="utf-8"))
    polygons = [poly for f in fc["features"] for poly in f["geometry"]["coordinates"]]

    markets, cands = [], []
    for el in d["elements"]:
        pos = _poi(el)
        if not pos or not _in_tashkent(pos[0], pos[1], polygons):
            continue
        t = el.get("tags", {})
        if any(k in t for k in ("highway", "public_transport", "railway", "route", "type")) and "shop" not in t:
            continue
        name = (t.get("name:ru") or t.get("name") or "").strip()
        if t.get("amenity") == "marketplace" and not MALL_NAME.search(name):
            markets.append(pos)  # a bazaar, not a mall (used below to drop market pavilions tagged shop=mall)
            continue
        if any(t.get(k) in v for k, v in NOT_A_MALL_TAGS.items()) or (name and MALL_NAME_EXCLUDE.search(name)):
            continue
        if t.get("shop") == "mall":
            rank = 0
        elif name and MALL_NAME.search(name) and _is_place_level(t):
            rank = 1
        else:
            continue  # department_store / other without a mall-like name: corner shops, furniture, etc.
        cands.append({"rank": rank, "named": bool(name), "name": name or "Торговый центр",
                      "osm_id": f"{el['type']}/{el['id']}", "lat": pos[0], "lon": pos[1]})

    def near(a, b, m):
        return abs(a[0] - b[0]) * 111_000 < m and abs(a[1] - b[1]) * 84_000 < m

    out = []
    # named first, then shop=mall first: duplicates within 150 m keep the best one
    for c in sorted(cands, key=lambda c: (not c["named"], c["rank"])):
        p = (c["lat"], c["lon"])
        if not c["named"] and any(near(p, m, 200) for m in markets):
            continue  # unnamed "mall" pavilions of a bazaar
        # the same mall mapped twice (building + point, or an unnamed copy): keep one. Different named malls
        # next to each other (e.g. Атлас and Медиапарк) are both kept.
        if any(near(p, (o["lat"], o["lon"]), 150) and (not c["named"] or not o["named"] or o["key"] == _norm(c["name"]))
               for o in out):
            continue
        out.append({"osm_id": c["osm_id"], "name": c["name"], "lat": round(c["lat"], 6), "lon": round(c["lon"], 6),
                    "named": c["named"], "key": _norm(c["name"])})
    for o in out:
        del o["named"], o["key"]
    out.sort(key=lambda x: (x["name"], x["lat"]))
    (OUT / "malls.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"malls: {len(out)}")


MARKET_NAME = re.compile(r"(базар|рынок|bozor|bazar|market)", re.I)
# supermarket chains are sometimes tagged as marketplace by mistake
NOT_A_MARKET = re.compile(r"(korzinka|корзинк|makro|макро|havas|хавас|супермаркет|supermarket|мини.?маркет)", re.I)


def build_markets(raw: Path | None) -> None:
    b = MALLS_BBOX
    q = (f'[out:json][timeout:170];(nwr["amenity"="marketplace"]({b});'
         f'nwr["landuse"~"^(retail|commercial)$"]["name"~"(базар|рынок|bozor|bazar|market)",i]({b}););out center tags;')
    d = load(raw, "markets_raw.json", q)
    fc = json.loads((OUT / "districts.geojson").read_text(encoding="utf-8"))
    polygons = [poly for f in fc["features"] for poly in f["geometry"]["coordinates"]]
    cands = []
    for el in d["elements"]:
        pos = _poi(el)
        if not pos or not _in_tashkent(pos[0], pos[1], polygons):
            continue
        t = el.get("tags", {})
        names = " ".join(filter(None, (t.get("name:ru"), t.get("name"), t.get("name:en"))))
        if NOT_A_MARKET.search(names):
            continue
        if t.get("amenity") != "marketplace" and not MARKET_NAME.search(names):
            continue
        name = (t.get("name:ru") or t.get("name") or "").strip()
        cands.append({"named": bool(name), "name": name or "Рынок", "osm_id": f"{el['type']}/{el['id']}",
                      "lat": pos[0], "lon": pos[1]})

    def near(a, b, m):
        return abs(a[0] - b[0]) * 111_000 < m and abs(a[1] - b[1]) * 84_000 < m

    out = []
    for c in sorted(cands, key=lambda c: not c["named"]):
        p = (c["lat"], c["lon"])
        # the same bazaar mapped as area + point, or its unnamed parts: keep one (300 m - bazaars are large)
        if any(near(p, (o["lat"], o["lon"]), 300) and (not c["named"] or o["key"] == _norm(c["name"])) for o in out):
            continue
        out.append({"osm_id": c["osm_id"], "name": c["name"], "lat": round(c["lat"], 6), "lon": round(c["lon"], 6),
                    "key": _norm(c["name"])})
    for o in out:
        del o["key"]
    out.sort(key=lambda x: (x["name"], x["lat"]))
    (OUT / "markets.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"markets: {len(out)}")


# hospitals: every amenity/healthcare=hospital (incl. private medical centres with beds);
# clinics only when the name says it is a polyclinic / hospital - private dental, beauty etc. clinics are not
# what buyers mean by "a hospital nearby"
HOSPITAL_NAME = re.compile(r"(поликлиник|poliklinika|больниц|госпитал|gospital|hospital|kasalxona|shifoxona|роддом|родильн)", re.I)
NOT_A_HOSPITAL = re.compile(r"(стомат|dental|dent\b|ветерин|veterin|\bvet\b|аптек|pharma|dorixona|эстет|aesthetic|cosmet|космет|beauty)", re.I)


def build_hospitals(raw: Path | None) -> None:
    b = MALLS_BBOX
    q = (f'[out:json][timeout:170];(nwr["amenity"~"^(hospital|clinic)$"]({b});'
         f'nwr["healthcare"~"^(hospital|clinic)$"]({b}););out center tags;')
    d = load(raw, "hospitals_raw.json", q)
    fc = json.loads((OUT / "districts.geojson").read_text(encoding="utf-8"))
    polygons = [poly for f in fc["features"] for poly in f["geometry"]["coordinates"]]
    cands = []
    for el in d["elements"]:
        pos = _poi(el)
        if not pos or not _in_tashkent(pos[0], pos[1], polygons):
            continue
        t = el.get("tags", {})
        names = " ".join(filter(None, (t.get("name:ru"), t.get("name"), t.get("name:en"), t.get("name:uz"))))
        if NOT_A_HOSPITAL.search(names) or "dentist" in t.get("healthcare:speciality", ""):
            continue
        is_hospital = t.get("amenity") == "hospital" or t.get("healthcare") == "hospital"
        if not is_hospital and not HOSPITAL_NAME.search(names):
            continue
        name = (t.get("name:ru") or t.get("name") or "").strip()
        cands.append({"named": bool(name), "name": name or "Больница", "osm_id": f"{el['type']}/{el['id']}",
                      "lat": pos[0], "lon": pos[1]})

    def near(a, b, m):
        return abs(a[0] - b[0]) * 111_000 < m and abs(a[1] - b[1]) * 84_000 < m

    out = []
    for c in sorted(cands, key=lambda c: not c["named"]):
        p = (c["lat"], c["lon"])
        # the same hospital as area + point, or its unnamed buildings: keep one
        if any(near(p, (o["lat"], o["lon"]), 150) and (not c["named"] or o["key"] == _norm(c["name"])) for o in out):
            continue
        out.append({"osm_id": c["osm_id"], "name": c["name"], "lat": round(c["lat"], 6), "lon": round(c["lon"], 6),
                    "key": _norm(c["name"])})
    for o in out:
        del o["key"]
    out.sort(key=lambda x: (x["name"], x["lat"]))
    (OUT / "hospitals.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"hospitals: {len(out)}")


ROAD_CLASSES = ("motorway", "trunk", "primary", "secondary")


def build_roads(raw: Path | None) -> None:
    q = (f'[out:json][timeout:190];area(id:{TASHKENT_AREA})->.a;'
         f'way["highway"~"^({"|".join(ROAD_CLASSES)})$"](area.a);out geom tags;')
    d = load(raw, "roads_raw.json", q)
    features, points = [], 0
    for el in d["elements"]:
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        coords = []
        for p in geom:  # 5 decimals ~ 1 m; drop consecutive duplicates
            c = [round(p["lon"], 5), round(p["lat"], 5)]
            if not coords or coords[-1] != c:
                coords.append(c)
        if len(coords) < 2:
            continue
        points += len(coords)
        t = el.get("tags", {})
        features.append({
            "type": "Feature",
            "properties": {"road_class": t["highway"], "name": t.get("name:ru") or t.get("name")},
            "geometry": {"type": "LineString", "coordinates": coords},
        })
    fc = {"type": "FeatureCollection", "attribution": "(c) OpenStreetMap contributors, ODbL", "features": features}
    (OUT / "roads.geojson").write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"roads: {len(features)} ways, {points} points")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", type=Path, default=None)
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    build_metro(args.raw)
    build_districts(args.raw)
    build_pois(args.raw, "school", '["amenity"="school"]', "Школа", SCHOOL_EXCLUDE)
    build_malls(args.raw)
    build_markets(args.raw)
    build_hospitals(args.raw)
    build_roads(args.raw)
