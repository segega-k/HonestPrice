"""
Model v2 features: a district baseline + the listing's deviation from it.

v1 (the ML team's model, ml/train.py) predicts log(price) from scratch, starting at the average over all listings.
v2 starts from what a property of this type typically costs in its district and learns how this listing
differs from that — including its size:

    log(price) = log(baseline) + residual
    baseline   = typical (median) price of an apartment / a house in this district

The area is NOT multiplied into the baseline: the model learns how the price grows with the area (and that the
price per m² falls for big flats) instead of a fixed «price per m² × area». The district's price per m² is a
feature, so the model knows how expensive a square metre is there.

- The baseline is a median per (property type, district), shrunk towards the city and the whole dataset when a
  district has few listings (Bektemir has 7 apartments), so it never rests on a handful of ads.
- The choices (no area in the baseline, SHRINK = 30, absolute coordinates for the micro-location next to the
  district-relative distance) were picked on the same 5-fold CV as v1.
- Distance to the center is relative to the district's typical distance: the district already carries its share
  of the distance effect, the model only sees whether this listing is closer or farther than usual in its district.
- "Urgent" is not a feature (it says something about the seller, not the property).
- Keyword patterns are cleaner than v1's (a bare «ремонт» also matched «требует ремонта»), and their direction
  is fixed by monotone constraints: renovation / furniture / parking / metro / first line can only raise the
  price, «без ремонта / коробка» can only lower it.

Reuses the ML team's code read-only (train.py: haversine, the Tashkent center, the cleaning rules). The dataset is
only read.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))
from train import TASHKENT_CENTER, haversine_km  # noqa: E402  (the ML team's code, unchanged)

# Keyword flags on the lower-cased title + description (Russian / Uzbek, as in the listings).
TEXT_FLAGS_V2 = {
    "renovated": r"евроремонт|евро ремонт|евро-ремонт|дизайнерск\w* ремонт|косметическ\w* ремонт|свеж\w* ремонт"
                 r"|хорош\w* ремонт|отличн\w* ремонт|с ремонтом|yevroremont|evroremont|evro remont|ta'mirlangan"
                 r"|tamirlangan|таъмирланган",
    "furnished": r"мебел|mebel|jihoz|техник",
    "new_building": r"новостро|жк |жилой комплекс|новый дом|yangi bino|yangi uy|turar joy majmua",
    "no_repair": r"без ремонт|без отделк|коробк|karobka|qora suvoq|чернов|требует ремонт|под ремонт|ta'mirsiz",
    "parking": r"парков|parking|гараж|garaj",
    "metro": r"метро|metro",
    "first_line": r"первая линия|1-я линия|birinchi qator",
}
# +1: can only raise the price, -1: can only lower it, 0: free
KEYWORD_DIRECTION = {"renovated": 1, "furnished": 1, "new_building": 0, "no_repair": -1, "parking": 1,
                     "metro": 1, "first_line": 1}

NUM_FEATURES = [
    "area_m2", "land_area_sotka", "rooms", "floor", "total_floors", "floor_ratio", "is_first_floor",
    "is_last_floor", "area_per_room", "latitude", "longitude", "dist_center_rel", "is_tashkent",
    "desc_len", "n_images", "base_log_ppm",
] + [f"kw_{k}" for k in TEXT_FLAGS_V2]
CAT_FEATURES = ["property_type", "city", "district_any"]
FEATURES = NUM_FEATURES + CAT_FEATURES
MONOTONE = {"dist_center_rel": -1, **{f"kw_{k}": d for k, d in KEYWORD_DIRECTION.items()}}

SHRINK = 30  # a group with n listings gets weight n / (n + SHRINK) against its parent level


def _col(df: pd.DataFrame, name: str, default=np.nan) -> pd.Series:
    return df[name] if name in df else pd.Series(default, index=df.index)


def base_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Columns the baseline needs: type, city, district, size (m²) and distance to the center."""
    out = pd.DataFrame(index=df.index)
    out["property_type"] = _col(df, "property_type", "unknown").fillna("unknown").astype(str)
    out["city"] = _col(df, "city", "unknown").fillna("unknown").astype(str)
    out["district_any"] = (_col(df, "district_norm").fillna(_col(df, "district")).fillna("unknown").astype(str))
    area = pd.to_numeric(_col(df, "area_m2"), errors="coerce")
    land = pd.to_numeric(_col(df, "land_area_sotka"), errors="coerce") * 100  # 1 sotka = 100 m²
    # size: only for the district's price per m² (a feature); the baseline itself is the typical price, not × area
    out["size_m2"] = area.where(area > 0, land.where(land > 0))
    lat = pd.to_numeric(_col(df, "latitude"), errors="coerce")
    lon = pd.to_numeric(_col(df, "longitude"), errors="coerce")
    out["dist_center_km"] = haversine_km(lat, lon, *TASHKENT_CENTER)
    return out


class DistrictBaseline:
    """Typical log price per m² (and log price, and distance to the center) per type × district, shrunk to
    type × city, then type, then all listings. Fit on training rows only."""

    LEVELS = (("property_type", "city", "district_any"), ("property_type", "city"), ("property_type",))

    def fit(self, b: pd.DataFrame, price: pd.Series) -> "DistrictBaseline":
        d = b.assign(log_ppm=np.log(price / b["size_m2"]), log_price=np.log(price))
        self.tables = {}
        for value in ("log_ppm", "log_price", "dist_center_km"):
            col = d[value].replace([np.inf, -np.inf], np.nan)
            glob = float(col.median())
            tables = []
            parent = None
            for level in reversed(self.LEVELS):
                g = d.assign(v=col).dropna(subset=["v"]).groupby(list(level))["v"].agg(["median", "size"])
                if parent is None:
                    prior = pd.Series(glob, index=g.index)
                else:
                    keys = [tuple(k) if isinstance(k, tuple) else (k,) for k in g.index]
                    prior = pd.Series([parent.get(k[:-1], glob) for k in keys], index=g.index)
                shrunk = (g["size"] * g["median"] + SHRINK * prior) / (g["size"] + SHRINK)
                table = {(k if isinstance(k, tuple) else (k,)): float(v) for k, v in shrunk.items()}
                tables.insert(0, table)
                parent = table
            self.tables[value] = (tables, glob)
        return self

    def _lookup(self, b: pd.DataFrame, value: str) -> pd.Series:
        tables, glob = self.tables[value]
        out = []
        for row in b[["property_type", "city", "district_any"]].itertuples(index=False):
            key = tuple(row)
            v = None
            for level, table in zip(self.LEVELS, tables):
                v = table.get(key[: len(level)])
                if v is not None:
                    break
            out.append(glob if v is None else v)
        return pd.Series(out, index=b.index, dtype=float)

    def transform(self, b: pd.DataFrame) -> pd.DataFrame:
        return pd.DataFrame({
            "base_log_ppm": self._lookup(b, "log_ppm"),
            "base_log_price": self._lookup(b, "log_price"),  # typical price of this type in the district
            "dist_median": self._lookup(b, "dist_center_km"),
        }, index=b.index)


def build_features_v2(df: pd.DataFrame, baseline: DistrictBaseline, categories: dict | None = None):
    """(features X, baseline log price) for raw listing rows (columns of all_listings.csv)."""
    b = base_columns(df)
    base = baseline.transform(b)
    X = pd.DataFrame(index=df.index)
    for c in ["area_m2", "land_area_sotka", "rooms", "floor", "total_floors", "latitude", "longitude"]:
        X[c] = pd.to_numeric(_col(df, c), errors="coerce")
    X["floor_ratio"] = X["floor"] / X["total_floors"]
    X["is_first_floor"] = (X["floor"] == 1).astype(float)
    X["is_last_floor"] = ((X["floor"] == X["total_floors"]) & X["floor"].notna()).astype(float)
    X["area_per_room"] = X["area_m2"] / X["rooms"].replace(0, np.nan)
    X["dist_center_rel"] = b["dist_center_km"] - base["dist_median"]
    X["is_tashkent"] = (b["city"] == "Toshkent").astype(float)
    desc = _col(df, "description", "").fillna("").astype(str)
    text = (_col(df, "title", "").fillna("").astype(str) + " " + desc).str.lower()
    X["desc_len"] = desc.str.len().astype(float)
    imgs = _col(df, "images", "[]").fillna("[]").astype(str)
    X["n_images"] = imgs.str.count("http").astype(float)
    X["base_log_ppm"] = base["base_log_ppm"]
    for k, pat in TEXT_FLAGS_V2.items():
        X[f"kw_{k}"] = text.str.contains(pat, regex=True).astype(float)
    for c in CAT_FEATURES:
        values = b[c]
        cats = categories[c] if categories else sorted(values.unique())
        X[c] = pd.Categorical(values, categories=cats)
    return X[FEATURES], base["base_log_price"]


def categories_of(X: pd.DataFrame) -> dict:
    return {c: list(X[c].cat.categories) for c in CAT_FEATURES}
