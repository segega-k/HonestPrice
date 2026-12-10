"""
Inference on model v2 (ml/v2): the district's typical price, corrected by LightGBM for this listing.

price = exp(baseline_log + residual), where baseline is the typical price of this property type (per m² × area for
apartments) in the district and the residual comes from the model. The explanation starts from the district:
base_usd = exp(baseline_log + model bias + the model's own district correction) — «the typical price of such a
property in this district» — and the factors say how this listing differs from it (the district is in the base,
it is not repeated as a factor).
"""
from __future__ import annotations

import math
from pathlib import Path

import joblib
import pandas as pd

from .model import (ML_DIR, TYPICAL_PHOTOS, FEATURE_FACTORS, Prediction, base_feature, factor_of, sha256,
                    usd_contributions)

V2_DIR = ML_DIR / "v2"
MODEL_V2_PATH = V2_DIR / "models" / "model_sale_v2.joblib"
SUMS_V2_PATH = V2_DIR / "MODEL_SHA256SUMS"
RUNTIME_FILES_V2 = ("v2/models/model_sale_v2.joblib", "v2/metrics_v2.json", "v2/features.py")

from v2.features import build_features_v2  # noqa: E402  (ML_DIR is on sys.path, see model.py)

# v2 features that v1 does not have
FEATURE_FACTORS_V2 = {**FEATURE_FACTORS, "dist_center_rel": "location", "base_log_ppm": "district"}


class PriceModelV2:
    id = "v2"

    def __init__(self, path: Path = MODEL_V2_PATH):
        b = joblib.load(path)
        self.baseline, self.categories, self.model = b["baseline"], b["categories"], b["model"]
        self.interval = b["interval_log"]
        self.sha256 = sha256(path)
        self.version = f"v2 · district baseline + LightGBM {b['deal_type']} · {self.sha256[:8]}"

    def features(self, listing: dict):
        X, base_log = build_features_v2(pd.DataFrame([listing]), self.baseline, self.categories)
        X["n_images"] = float(TYPICAL_PHOTOS.get(listing.get("property_type"), 8))
        return X, float(base_log.iloc[0])

    def predict(self, listing: dict) -> Prediction:
        X, base_log = self.features(listing)
        property_type = listing.get("property_type", "apartment")
        contrib = self.model.predict(X, pred_contrib=True)[0]
        bias, by_factor = float(contrib[-1]), {}
        for name, value in zip(X.columns, contrib[:-1]):
            f = base_feature("x__" + name)
            k = FEATURE_FACTORS_V2.get(f) if f != "land_area_sotka" else factor_of(f, property_type)
            k = k or "listing"
            by_factor[k] = by_factor.get(k, 0.0) + float(value)
        start = base_log + bias + by_factor.pop("district", 0.0)
        log_p = base_log + float(self.model.predict(X)[0])
        return Prediction(
            price_usd=math.exp(log_p),
            low_usd=math.exp(log_p + self.interval["lo"]),
            high_usd=math.exp(log_p + self.interval["hi"]),
            base_usd=math.exp(start),
            contributions=usd_contributions(start, by_factor),
            model_version=self.version,
            model_id=self.id,
            base_scope="district",
        )
