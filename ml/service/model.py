"""
Inference on the ML team's model, without changing it.

- The model file (models/model_sale.joblib) and the ML team's code (train.py, predict.py) are used as delivered;
  their SHA-256 are pinned in ml/MODEL_SHA256SUMS and checked at startup.
- Features are built by train.build_features, the same function the model was trained with.
- The price is computed exactly like predict.py: exp(mean of the bundle's models over log(price)),
  the 80% interval from the bundle's interval_log.

The only thing added here is what the backend needs on top of predict.py:
- a typical photo count (the model counts photos of a listing; an estimate has none);
- the explanation: LightGBM SHAP contributions (log scale), grouped into a few human factors and
  converted to USD so that base_usd + sum(impact_usd) == price_usd.
"""
from __future__ import annotations

import hashlib
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parents[1]
MODEL_PATH = ML_DIR / "models" / "model_sale.joblib"
SUMS_PATH = ML_DIR / "MODEL_SHA256SUMS"

if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))
from train import build_features  # noqa: E402  (the ML team's feature code, unchanged)

# Median number of photos per listing in ml/data/all_listings.csv, by property type.
# The model counts photos (n_images); an estimate request has none, and 0 photos would read as a poor listing.
TYPICAL_PHOTOS = {"apartment": 8, "house": 8, "land": 4}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pinned_hashes(sums: Path = SUMS_PATH) -> dict[str, str]:
    """A MODEL_SHA256SUMS file: '<sha256>  <path relative to ml/>' per line."""
    out = {}
    for line in sums.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            digest, name = line.split(maxsplit=1)
            out[name.lstrip("*")] = digest
    return out


# what the service needs at runtime (the Docker image does not carry the dataset)
RUNTIME_FILES = ("train.py", "metrics.json", "models/model_sale.joblib")


def verify_files(names: tuple[str, ...] | None = None, sums: Path = SUMS_PATH) -> list[str]:
    """Pinned ML files (all, or only `names`) whose content differs from the pinned hash; empty = intact."""
    pinned = pinned_hashes(sums)
    return [name for name, digest in pinned.items() if (names is None or name in names)
            and (not (ML_DIR / name).exists() or sha256(ML_DIR / name) != digest)]


# ───── explanation: model features -> factor keys shown to the user ─────

KEYWORD_FACTORS = {
    "kw_renovated": "renovation",
    "kw_no_repair": "renovation",
    "kw_furnished": "furnishing",
    "kw_new_building": "new_building",
    "kw_parking": "parking",
    "kw_metro": "metro",
    "kw_urgent": "urgent",
    "kw_first_line": "first_line",
}
FEATURE_FACTORS = {
    "area_m2": "area",
    "area_per_room": "area",
    "rooms": "rooms",
    "floor": "floor",
    "total_floors": "floor",
    "floor_ratio": "floor",
    "is_first_floor": "floor",
    "is_last_floor": "floor",
    "latitude": "location",
    "longitude": "location",
    "dist_center_km": "location",
    "district_any": "district",
    "city": "district",
    "is_tashkent": "district",
    "property_type": "property_type",
    "desc_len": "listing",
    "n_images": "listing",
    **KEYWORD_FACTORS,
}
FACTOR_KEYS = sorted(set(FEATURE_FACTORS.values()) | {"land_area"})
CATEGORICAL = ("property_type", "city", "district_any")


def base_feature(transformed_name: str) -> str:
    """'num__missingindicator_floor' -> 'floor', 'cat__district_any_Юнусабадский район' -> 'district_any'."""
    name = transformed_name.split("__", 1)[1]
    if name.startswith("missingindicator_"):
        return name[len("missingindicator_"):]
    for c in CATEGORICAL:
        if name.startswith(c + "_"):
            return c
    return name


def factor_of(feature: str, property_type: str) -> str:
    if feature == "land_area_sotka":
        # apartments never have a plot: that part of the effect belongs to "it is an apartment"
        return "property_type" if property_type == "apartment" else "land_area"
    return FEATURE_FACTORS.get(feature, "listing")


def usd_contributions(start_log: float, by_factor: dict[str, float]) -> list[dict]:
    """Log-scale contributions -> USD: apply them one by one, biggest first; each factor gets the price change it
    causes at that step. The steps add up exactly: exp(start) + sum(impacts) = exp(start + sum(phi))."""
    cur, out = start_log, []
    for k, phi in sorted(by_factor.items(), key=lambda kv: -abs(kv[1])):
        nxt = cur + phi
        out.append({"feature": k, "impact_usd": math.exp(nxt) - math.exp(cur)})
        cur = nxt
    return out


@dataclass
class Prediction:
    price_usd: float
    low_usd: float
    high_usd: float
    base_usd: float
    contributions: list[dict]
    model_version: str
    model_id: str = "v1"
    base_scope: str = "market"  # what base_usd is: the market average (v1) or the district's typical price (v2)


class PriceModel:
    id = "v1"

    def __init__(self, path: Path = MODEL_PATH):
        self.bundle = joblib.load(path)
        self.models = self.bundle["models"]
        self.interval = self.bundle["interval_log"]
        self.sha256 = sha256(path)
        self.version = f"{self.bundle['best']} {self.bundle['deal_type']} · {self.sha256[:8]}"

    def features(self, listing: dict) -> pd.DataFrame:
        """Feature frame for one listing: train.build_features + a typical photo count."""
        df = pd.DataFrame([listing])
        X = build_features(df)
        X["n_images"] = float(TYPICAL_PHOTOS.get(listing.get("property_type"), 8))
        return X

    def log_price(self, X: pd.DataFrame) -> float:
        # exactly predict.py: mean over the bundle's models in log scale
        return float(np.mean([m.predict(X) for m in self.models.values()], axis=0)[0])

    def contributions_log(self, X: pd.DataFrame, property_type: str) -> tuple[float, dict[str, float]]:
        """(bias, {factor: SHAP sum}) in log scale, averaged over the bundle's models like the price."""
        bias, by_factor = 0.0, {}
        for pipe in self.models.values():
            pre, m = pipe.named_steps["pre"], pipe.named_steps["m"]
            contrib = m.predict(pre.transform(X), pred_contrib=True)[0]
            bias += contrib[-1] / len(self.models)
            for name, value in zip(pre.get_feature_names_out(), contrib[:-1]):
                k = factor_of(base_feature(name), property_type)
                by_factor[k] = by_factor.get(k, 0.0) + value / len(self.models)
        return bias, by_factor

    def predict(self, listing: dict) -> Prediction:
        X = self.features(listing)
        log_p = self.log_price(X)
        bias, by_factor = self.contributions_log(X, listing.get("property_type", "apartment"))

        base = math.exp(bias)
        contributions = usd_contributions(bias, by_factor)
        price = math.exp(log_p)
        return Prediction(
            price_usd=price,
            low_usd=math.exp(log_p + self.interval["lo"]),
            high_usd=math.exp(log_p + self.interval["hi"]),
            base_usd=base,
            contributions=contributions,
            model_version=self.version,
        )
