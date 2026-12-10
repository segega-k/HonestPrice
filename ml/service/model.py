"""
Inference on the ML team's model, without changing it.

- The model file (models/model_sale.joblib) and the ML team's code (train.py, predict.py) are used as delivered;
  their SHA-256 are pinned in ml/MODEL_SHA256SUMS and checked at startup.
- Features are built by train.build_features, the same function the model was trained with.
- The price is computed exactly like predict.py: exp(mean of the bundle's models over log(price)),
  the 80% interval from the bundle's interval_log.

The only thing added here is a typical photo count (the model counts photos of a listing; an estimate has none).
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


def pinned_hashes() -> dict[str, str]:
    """ml/MODEL_SHA256SUMS: '<sha256>  <path relative to ml/>' per line."""
    out = {}
    for line in SUMS_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            digest, name = line.split(maxsplit=1)
            out[name.lstrip("*")] = digest
    return out


# what the service needs at runtime (the Docker image does not carry the dataset)
RUNTIME_FILES = ("train.py", "metrics.json", "models/model_sale.joblib")


def verify_files(names: tuple[str, ...] | None = None) -> list[str]:
    """Delivered ML files (all, or only `names`) whose content differs from the pinned hash; empty = intact."""
    pinned = pinned_hashes()
    return [name for name, digest in pinned.items() if (names is None or name in names)
            and (not (ML_DIR / name).exists() or sha256(ML_DIR / name) != digest)]


@dataclass
class Prediction:
    price_usd: float
    low_usd: float
    high_usd: float
    base_usd: float
    contributions: list[dict]
    model_version: str


class PriceModel:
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

    def predict(self, listing: dict) -> Prediction:
        X = self.features(listing)
        log_p = self.log_price(X)
        price = math.exp(log_p)
        return Prediction(
            price_usd=price,
            low_usd=math.exp(log_p + self.interval["lo"]),
            high_usd=math.exp(log_p + self.interval["hi"]),
            base_usd=price,  # no explanation yet
            contributions=[],
            model_version=self.version,
        )
