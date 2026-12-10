"""Run from ml/:  python -m pytest service"""
import math
import os

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from service.app import app
from service.model import FACTOR_KEYS, ML_DIR, TYPICAL_PHOTOS, pinned_hashes, verify_files

client = TestClient(app)

FLAT = {
    "property_type": "apartment", "area_m2": 65, "rooms": 2, "floor": 5, "total_floors": 9,
    "latitude": 41.36, "longitude": 69.29, "city": "Toshkent", "district_norm": "Юнусабадский район",
    "title": "", "description": "Евроремонт, с мебелью. До метро «Минор» 400 м.",
}
HOUSE = {
    "property_type": "house", "area_m2": 220, "land_area_sotka": 5, "rooms": 5, "total_floors": 2,
    "latitude": 41.29, "longitude": 69.20, "city": "Toshkent", "district_norm": "Чиланзарский район",
    "title": "", "description": "",
}


def test_delivered_files_are_untouched():
    names = pinned_hashes()
    assert "models/model_sale.joblib" in names and "train.py" in names and "predict.py" in names
    assert verify_files() == []


def test_price_is_the_models_own_prediction():
    """Same number as the ML team's predict.py for a listing with the typical photo count."""
    cwd = os.getcwd()
    os.chdir(ML_DIR)  # predict.py loads models/ relative to the working directory
    try:
        from predict import predict_df
        photos = '["' + '", "'.join(f"http://x/{i}" for i in range(TYPICAL_PHOTOS["apartment"])) + '"]'
        expected = predict_df(pd.DataFrame([{**FLAT, "images": photos}])).iloc[0]
    finally:
        os.chdir(cwd)
    r = client.post("/predict", json=FLAT).json()
    assert r["price_usd"] == pytest.approx(expected.predicted_usd, abs=1)
    assert r["low_usd"] == pytest.approx(expected.low_usd, abs=1)
    assert r["high_usd"] == pytest.approx(expected.high_usd, abs=1)


@pytest.mark.parametrize("listing", [FLAT, HOUSE])
def test_contributions_add_up_to_the_price(listing):
    r = client.post("/predict", json=listing).json()
    assert 0 < r["low_usd"] <= r["price_usd"] <= r["high_usd"]
    total = r["base_usd"] + sum(c["impact_usd"] for c in r["contributions"])
    assert total == pytest.approx(r["price_usd"], rel=1e-9)
    assert {c["feature"] for c in r["contributions"]} <= set(FACTOR_KEYS)
    assert all(math.isfinite(c["impact_usd"]) for c in r["contributions"])


def test_apartment_has_no_plot_factor_house_has():
    flat = {c["feature"] for c in client.post("/predict", json=FLAT).json()["contributions"]}
    house = {c["feature"] for c in client.post("/predict", json=HOUSE).json()["contributions"]}
    assert "land_area" not in flat
    assert "land_area" in house


def test_bigger_flat_costs_more():
    small = client.post("/predict", json={**FLAT, "area_m2": 45}).json()["price_usd"]
    big = client.post("/predict", json={**FLAT, "area_m2": 120, "rooms": 4}).json()["price_usd"]
    assert big > small


def test_invalid_input_is_rejected():
    assert client.post("/predict", json={**FLAT, "property_type": "castle"}).status_code == 422
    assert client.post("/predict", json={k: v for k, v in FLAT.items() if k != "latitude"}).status_code == 422


def test_health_and_model_report():
    h = client.get("/health").json()
    assert h["status"] == "ok" and h["model_sha256"] == pinned_hashes()["models/model_sale.joblib"]
    m = client.get("/model").json()
    assert m["sale"]["best_model"] == "LightGBM"


def test_factor_keys_match_the_contract():
    """FACTOR_KEYS in shared/contract.ts lists exactly the groups this service returns."""
    import re

    ts = (ML_DIR.parent / "shared" / "contract.ts").read_text(encoding="utf-8")
    block = ts[ts.index("export const FACTOR_KEYS = [") : ts.index("] as const;", ts.index("export const FACTOR_KEYS"))]
    assert sorted(re.findall(r"'(\w+)'", block)) == sorted(FACTOR_KEYS)
