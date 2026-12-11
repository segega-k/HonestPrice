"""
Inference on model v2 (ml/v2): the ensemble of v1 and the district model.

- v1: the ML team's model (ml/models/model_sale.joblib, unchanged), via service.model.PriceModel;
- district model: the district's typical price × LightGBM correction (ml/v2/models/model_sale_v2.joblib).

log(price) = w · log(v1) + (1 − w) · log(district model), w = 0.5 (stored in the bundle).

The explanation is the same weighted mix of both models' SHAP contributions, so it adds up exactly. It starts from
the district: base = the mix of v1's average + v1's district effect and the district model's typical price +
its district correction — «the typical price of such a property in this district»; the factors say how this
listing differs from it (the district is in the base, not repeated as a factor).
"""
from __future__ import annotations

import math
from pathlib import Path

import joblib
import pandas as pd

from .model import (ML_DIR, TYPICAL_PHOTOS, FEATURE_FACTORS, Prediction, PriceModel, base_feature, factor_of,
                    sha256, usd_contributions)

V2_DIR = ML_DIR / "v2"
MODEL_V2_PATH = V2_DIR / "models" / "model_sale_v2.joblib"
SUMS_V2_PATH = V2_DIR / "MODEL_SHA256SUMS"
RUNTIME_FILES_V2 = ("v2/models/model_sale_v2.joblib", "v2/metrics_v2.json", "v2/features.py")

from v2.features import build_features_v2  # noqa: E402  (ML_DIR is on sys.path, see model.py)

# v2 features that v1 does not have
FEATURE_FACTORS_V2 = {**FEATURE_FACTORS, "dist_center_rel": "location", "base_log_ppm": "district"}


class PriceModelV2:
    id = "v2"

    def __init__(self, path: Path = MODEL_V2_PATH, v1: PriceModel | None = None):
        b = joblib.load(path)
        self.baseline, self.categories, self.model = b["baseline"], b["categories"], b["model"]
        self.interval = b["interval_log"]  # the ensemble's CV interval
        self.w = float(b["ensemble"]["weight_v1"])
        self.v1 = v1 or PriceModel()
        self.sha256 = sha256(path)
        self.version = f"v2 · v1 + district model ensemble {b['deal_type']} · {self.sha256[:8]}"

    def features(self, listing: dict):
        X, base_log = build_features_v2(pd.DataFrame([listing]), self.baseline, self.categories)
        X["n_images"] = float(TYPICAL_PHOTOS.get(listing.get("property_type"), 8))
        return X, float(base_log.iloc[0])

    def _district_part(self, listing: dict, property_type: str):
        """(log price, start = base + bias + district correction, other factors) of the district model."""
        X, base_log = self.features(listing)
        contrib = self.model.predict(X, pred_contrib=True)[0]
        bias, by_factor = float(contrib[-1]), {}
        for name, value in zip(X.columns, contrib[:-1]):
            f = base_feature("x__" + name)
            k = FEATURE_FACTORS_V2.get(f) if f != "land_area_sotka" else factor_of(f, property_type)
            k = k or "listing"
            by_factor[k] = by_factor.get(k, 0.0) + float(value)
        log_p = base_log + float(self.model.predict(X)[0])
        return log_p, base_log + bias + by_factor.pop("district", 0.0), by_factor

    def _v1_part(self, listing: dict, property_type: str):
        """(log price, start = v1's average + its district effect, other factors) of v1."""
        X = self.v1.features(listing)
        bias, by_factor = self.v1.contributions_log(X, property_type)
        # v2 has no «urgent» factor: v1's keyword effect for it counts as part of the listing text
        by_factor["listing"] = by_factor.get("listing", 0.0) + by_factor.pop("urgent", 0.0)
        return self.v1.log_price(X), bias + by_factor.pop("district", 0.0), by_factor

    def predict(self, listing: dict) -> Prediction:
        property_type = listing.get("property_type", "apartment")
        log1, start1, by1 = self._v1_part(listing, property_type)
        log2, start2, by2 = self._district_part(listing, property_type)
        w = self.w
        log_p = w * log1 + (1 - w) * log2
        start = w * start1 + (1 - w) * start2
        by_factor = {k: w * by1.get(k, 0.0) + (1 - w) * by2.get(k, 0.0) for k in set(by1) | set(by2)}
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
