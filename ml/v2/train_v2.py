"""
Train model v2 and compare it with v1 on the same folds.

v2 is an ensemble: the geometric mean of v1 (the ML team's model, used as delivered) and the district model
(district baseline + LightGBM on the deviation from it, ml/v2/features.py). The two make different mistakes, so
their average is more accurate than either: checked on the same random 5 folds as v1 AND on a spatial CV
(whole ~1.5 km map cells held out), because random folds can flatter models that learn from nearby listings.

Run from ml/:   python -m v2.train_v2
Reads ml/data/all_listings.csv (read-only, never written). Writes only into ml/v2/:
  models/model_sale_v2.joblib, metrics_v2.json, models/cv_predictions_sale_v2.csv

v1 is the ML team's model: its pipeline (train.make_models()["LightGBM"]) is cross-validated here in memory on the
same folds only to compare; ml/models/ and ml/metrics.json are not touched.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold, KFold

from train import RANDOM_STATE, build_features, clean, make_models, metrics  # the ML team's code, unchanged

from .features import (CAT_FEATURES, FEATURES, MONOTONE, TEXT_FLAGS_V2, DistrictBaseline, base_columns,
                       build_features_v2, categories_of)

ML_DIR = Path(__file__).resolve().parents[1]
DATA = ML_DIR / "data" / "all_listings.csv"
OUT = ML_DIR / "v2"
DEAL = "sale"
WEIGHT_V1 = 0.5  # ensemble weight of v1 in log space (fixed, not tuned on the CV)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def make_lgbm() -> lgb.LGBMRegressor:
    # v1's LightGBM settings + monotone constraints for distance and keywords
    return lgb.LGBMRegressor(
        n_estimators=900, learning_rate=0.03, num_leaves=31, min_child_samples=10, subsample=0.8,
        subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0, random_state=RANDOM_STATE, verbose=-1,
        monotone_constraints=[MONOTONE.get(f, 0) for f in FEATURES], monotone_constraints_method="advanced",
    )


def fit_v2(train_df: pd.DataFrame):
    baseline = DistrictBaseline().fit(base_columns(train_df), train_df["price"])
    X, base = build_features_v2(train_df, baseline)
    model = make_lgbm().fit(X, np.log(train_df["price"].values) - base.values, categorical_feature=CAT_FEATURES)
    return baseline, categories_of(X), model


def predict_v2(baseline, categories, model, df: pd.DataFrame) -> np.ndarray:
    X, base = build_features_v2(df, baseline, categories)
    return np.exp(base.values + model.predict(X))


def shap_shares(model, X: pd.DataFrame) -> dict:
    """Mean |SHAP| share per feature (log scale) — how much each feature moves predictions."""
    contrib = model.predict(X, pred_contrib=True)[:, :-1]
    share = np.abs(contrib).mean(axis=0)
    return {f: float(v) for f, v in zip(X.columns, share / share.sum() * 100)}


def cv_predictions(df: pd.DataFrame, splits) -> tuple[np.ndarray, np.ndarray]:
    """Out-of-fold predictions of v1 and of the district model."""
    pred_v1 = np.zeros(len(df))
    pred_district = np.zeros(len(df))
    for tr, te in splits:
        a, b = df.iloc[tr], df.iloc[te]
        v1 = make_models()["LightGBM"].fit(build_features(a), np.log(a["price"].values))
        pred_v1[te] = np.exp(v1.predict(build_features(b)))
        baseline, cats, model = fit_v2(a)
        pred_district[te] = predict_v2(baseline, cats, model, b)
    return pred_v1, pred_district


def ensemble(p_v1: np.ndarray, p_district: np.ndarray) -> np.ndarray:
    return np.exp(WEIGHT_V1 * np.log(p_v1) + (1 - WEIGHT_V1) * np.log(p_district))


def main():
    data_hash = sha256(DATA)
    raw = pd.read_csv(DATA)
    df = clean(raw[raw["deal_type"] == DEAL]).reset_index(drop=True)
    y = df["price"].values
    random_folds = list(KFold(5, shuffle=True, random_state=RANDOM_STATE).split(df))
    cells = (np.floor(df["latitude"] / 0.0135).astype(int).astype(str) + "_"
             + np.floor(df["longitude"] / 0.018).astype(int).astype(str))
    spatial_folds = list(GroupKFold(5).split(df, groups=cells))

    pred_v1, pred_district = cv_predictions(df, random_folds)
    pred_v2 = ensemble(pred_v1, pred_district)
    sp_v1, sp_district = cv_predictions(df, spatial_folds)
    sp_v2 = ensemble(sp_v1, sp_district)

    types = df["property_type"].values
    tash_apt = ((df["city"] == "Toshkent") & (df["property_type"] == "apartment")).values

    def report(p):
        return {"all": metrics(y, p),
                "by_property_type": {t: metrics(y[types == t], p[types == t]) for t in ("apartment", "house", "land")},
                "tashkent_apartments": metrics(y[tash_apt], p[tash_apt])}

    # final district model on all rows (v1 is the ML team's file, not retrained)
    baseline, cats, model = fit_v2(df)
    X_all, base_all = build_features_v2(df, baseline, cats)
    resid = np.log(y) - np.log(pred_v2)
    interval = {"lo": float(np.quantile(resid, 0.10)), "hi": float(np.quantile(resid, 0.90))}

    shares = shap_shares(model, X_all[tash_apt])
    gain = pd.Series(model.booster_.feature_importance("gain"), index=FEATURES)
    gain = (gain / gain.sum() * 100).sort_values(ascending=False).round(1)

    (OUT / "models").mkdir(exist_ok=True)
    model_path = OUT / "models" / f"model_{DEAL}_v2.joblib"
    joblib.dump({"version": "v2", "deal_type": DEAL, "baseline": baseline, "categories": cats, "model": model,
                 "features": FEATURES, "interval_log": interval, "text_flags": TEXT_FLAGS_V2,
                 "ensemble": {"weight_v1": WEIGHT_V1, "v1_model": "models/model_sale.joblib"}}, model_path)
    pd.DataFrame({"listing_id": df["listing_id"], "property_type": df["property_type"], "price": y,
                  "predicted_v1": pred_v1.round(0), "predicted_district": pred_district.round(0),
                  "predicted_v2": pred_v2.round(0)}).to_csv(
        OUT / "models" / f"cv_predictions_{DEAL}_v2.csv", index=False)

    report_json = {
        "dataset": {"file": "data/all_listings.csv", "sha256": data_hash, "rows_after_cleaning": int(len(df))},
        "cv": "5-fold KFold(shuffle=True, random_state=42) — the same folds for v1 and v2",
        "v2_is": f"ensemble: exp({WEIGHT_V1} * log(v1) + {1 - WEIGHT_V1} * log(district model))",
        "v1": report(pred_v1),
        "v2": report(pred_v2),
        "district_model": report(pred_district),
        "spatial_cv": {
            "folds": "GroupKFold(5) over ~1.5 km map cells: neighbours of a test listing are never in training",
            "v1": report(sp_v1), "v2": report(sp_v2), "district_model": report(sp_district),
        },
        "interval_80pct_log": interval,
        "v2_top_features_gain_%": gain.head(15).to_dict(),
        "v2_mean_abs_shap_share_%_tashkent_apartments": {k: round(v, 1) for k, v in
                                                          sorted(shares.items(), key=lambda kv: -kv[1])[:15]},
    }
    (OUT / "metrics_v2.json").write_text(json.dumps(report_json, ensure_ascii=False, indent=2), encoding="utf-8")
    assert sha256(DATA) == data_hash, "the dataset changed during training"
    for name, r in (("v1", report_json["v1"]), ("district", report_json["district_model"]), ("v2", report_json["v2"]),
                    ("v1 spatial", report_json["spatial_cv"]["v1"]), ("v2 spatial", report_json["spatial_cv"]["v2"])):
        print(f"{name}: all MedAPE {r['all']['MedianAPE_%']:.1f}%  MAPE {r['all']['MAPE_%']:.1f}%  "
              f"apartments {r['by_property_type']['apartment']['MedianAPE_%']:.1f}%  "
              f"houses {r['by_property_type']['house']['MedianAPE_%']:.1f}%  "
              f"Tashkent apartments {r['tashkent_apartments']['MedianAPE_%']:.1f}%")


if __name__ == "__main__":
    main()
