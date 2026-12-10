"""
HonestPrice ML service: HTTP wrapper around the ML team's model (contract: shared/contract.ts, ModelFeatures / Prediction).

Run (from ml/):  uvicorn service.app:app --port 8000
"""
from __future__ import annotations

import json
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from .model import ML_DIR, RUNTIME_FILES, PriceModel, verify_files

app = FastAPI(title="HonestPrice ML service", version="1.0.0")

_broken = verify_files(RUNTIME_FILES)
if _broken:
    raise RuntimeError(f"Delivered ML files were modified, refusing to start: {', '.join(_broken)}")
model = PriceModel()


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


@app.get("/health")
def health():
    return {"status": "ok", "model_version": model.version, "model_sha256": model.sha256}


@app.get("/model")
def model_info():
    """The ML team's cross-validation report (ml/metrics.json): candidates, chosen model, accuracy by type."""
    return json.loads((ML_DIR / "metrics.json").read_text(encoding="utf-8"))


@app.post("/predict", response_model=Prediction)
def predict(f: ModelFeatures):
    try:
        p = model.predict(f.model_dump())
    except Exception as e:  # noqa: BLE001 - report as a service error, not a crash
        raise HTTPException(status_code=500, detail=f"prediction failed: {e}") from e
    return Prediction(**p.__dict__)
