"""
HonestPrice ML service: HTTP wrapper around the price models (contract: shared/contract.ts, ModelFeatures / Prediction).

- v1: the ML team's model (ml/models, unchanged);
- v2: district baseline + LightGBM (ml/v2), trained on the same unchanged dataset.

Run (from ml/):  uvicorn service.app:app --port 8000
"""
from __future__ import annotations

import json
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from .model import ML_DIR, RUNTIME_FILES, PriceModel, verify_files
from .model_v2 import RUNTIME_FILES_V2, SUMS_V2_PATH, PriceModelV2

app = FastAPI(title="HonestPrice ML service", version="2.0.0")

_broken = verify_files(RUNTIME_FILES) + verify_files(RUNTIME_FILES_V2, SUMS_V2_PATH)
if _broken:
    raise RuntimeError(f"Pinned model files were modified, refusing to start: {', '.join(_broken)}")
_v1 = PriceModel()
MODELS = {"v1": _v1, "v2": PriceModelV2(v1=_v1)}  # v2 reuses the loaded v1
model = MODELS["v1"]
ModelId = Literal["v1", "v2"]


def _summary(m: dict) -> dict:
    """Median error by property type from a metrics report."""
    return {t: round(m[t]["MedianAPE_%"], 1) for t in ("apartment", "house") if t in m}


class ModelFeatures(BaseModel):
    """One listing in the columns of ml/data/all_listings.csv that the model reads (see train.build_features)."""

    property_type: Literal["apartment", "house", "land"]
    area_m2: Optional[float] = Field(None, gt=0)
    land_area_sotka: Optional[float] = Field(None, gt=0)
    rooms: Optional[float] = Field(None, ge=0)
    floor: Optional[float] = Field(None, ge=1)
    total_floors: Optional[float] = Field(None, ge=1)
    latitude: float = Field(..., ge=37, le=46)
    longitude: float = Field(..., ge=55, le=74)
    city: str = "Toshkent"
    district_norm: Optional[str] = None
    title: str = ""
    description: str = Field("", max_length=10_000)


class Contribution(BaseModel):
    feature: str
    impact_usd: float


class Prediction(BaseModel):
    price_usd: float
    low_usd: float
    high_usd: float
    base_usd: float
    contributions: list[Contribution]
    model_version: str
    model_id: ModelId
    base_scope: Literal["market", "district"]


@app.get("/health")
def health():
    return {"status": "ok", "model_version": model.version, "model_sha256": model.sha256,
            "models": {k: {"version": m.version, "sha256": m.sha256} for k, m in MODELS.items()}}


@app.get("/models")
def models():
    """The models a request can choose, with their cross-validated median error (%) by property type."""
    v1 = json.loads((ML_DIR / "metrics.json").read_text(encoding="utf-8"))["sale"]["best_by_property_type"]
    v2 = json.loads((ML_DIR / "v2" / "metrics_v2.json").read_text(encoding="utf-8"))["v2"]["by_property_type"]
    return [
        {"id": "v1", "version": MODELS["v1"].version, "median_error_pct": _summary(v1)},
        {"id": "v2", "version": MODELS["v2"].version, "median_error_pct": _summary(v2)},
    ]


@app.get("/model")
def model_info():
    """The ML team's cross-validation report (ml/metrics.json): candidates, chosen model, accuracy by type."""
    return json.loads((ML_DIR / "metrics.json").read_text(encoding="utf-8"))


@app.post("/predict", response_model=Prediction)
def predict(f: ModelFeatures, model_id: ModelId = Query("v1", alias="model")):
    try:
        p = MODELS[model_id].predict(f.model_dump())
    except Exception as e:  # noqa: BLE001 - report as a service error, not a crash
        raise HTTPException(status_code=500, detail=f"prediction failed: {e}") from e
    return Prediction(**p.__dict__)
