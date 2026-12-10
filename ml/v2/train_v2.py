"""
Train model v2 (district baseline + LightGBM on the deviation from it) and compare it with v1 on the same folds.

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
from sklearn.model_selection import KFold

from train import RANDOM_STATE, build_features, clean, make_models, metrics  # the ML team's code, unchanged

from .features import (CAT_FEATURES, FEATURES, MONOTONE, TEXT_FLAGS_V2, DistrictBaseline, base_columns,
                       build_features_v2, categories_of)

ML_DIR = Path(__file__).resolve().parents[1]
DATA = ML_DIR / "data" / "all_listings.csv"
OUT = ML_DIR / "v2"
DEAL = "sale"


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


def main():
    data_hash = sha256(DATA)
    raw = pd.read_csv(DATA)
    df = clean(raw[raw["deal_type"] == DEAL]).reset_index(drop=True)
    y = df["price"].values
    cv = KFold(5, shuffle=True, random_state=RANDOM_STATE)

    pred_v1 = np.zeros(len(df))
    pred_v2 = np.zeros(len(df))
    for tr, te in cv.split(df):
        a, b = df.iloc[tr], df.iloc[te]
        v1 = make_models()["LightGBM"].fit(build_features(a), np.log(a["price"].values))
        pred_v1[te] = np.exp(v1.predict(build_features(b)))
        baseline, cats, model = fit_v2(a)
        pred_v2[te] = predict_v2(baseline, cats, model, b)

    types = df["property_type"].values
    tash_apt = ((df["city"] == "Toshkent") & (df["property_type"] == "apartment")).values

    def report(p):
        return {"all": metrics(y, p),
                "by_property_type": {t: metrics(y[types == t], p[types == t]) for t in ("apartment", "house", "land")},
                "tashkent_apartments": metrics(y[tash_apt], p[tash_apt])}

    # final v2 model on all rows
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
                 "features": FEATURES, "interval_log": interval, "text_flags": TEXT_FLAGS_V2}, model_path)
    pd.DataFrame({"listing_id": df["listing_id"], "property_type": df["property_type"], "price": y,
                  "predicted_v1": pred_v1.round(0), "predicted_v2": pred_v2.round(0)}).to_csv(
        OUT / "models" / f"cv_predictions_{DEAL}_v2.csv", index=False)

    report_json = {
        "dataset": {"file": "data/all_listings.csv", "sha256": data_hash, "rows_after_cleaning": int(len(df))},
        "cv": "5-fold KFold(shuffle=True, random_state=42) — the same folds for v1 and v2",
        "v1": report(pred_v1),
        "v2": report(pred_v2),
        "interval_80pct_log": interval,
        "v2_top_features_gain_%": gain.head(15).to_dict(),
        "v2_mean_abs_shap_share_%_tashkent_apartments": {k: round(v, 1) for k, v in
                                                          sorted(shares.items(), key=lambda kv: -kv[1])[:15]},
    }
    (OUT / "metrics_v2.json").write_text(json.dumps(report_json, ensure_ascii=False, indent=2), encoding="utf-8")
    assert sha256(DATA) == data_hash, "the dataset changed during training"
    for name, r in (("v1", report_json["v1"]), ("v2", report_json["v2"])):
        print(f"{name}: all MedAPE {r['all']['MedianAPE_%']:.1f}%  MAPE {r['all']['MAPE_%']:.1f}%  "
              f"apartments {r['by_property_type']['apartment']['MedianAPE_%']:.1f}%  "
              f"houses {r['by_property_type']['house']['MedianAPE_%']:.1f}%  "
              f"Tashkent apartments {r['tashkent_apartments']['MedianAPE_%']:.1f}%")


if __name__ == "__main__":
    main()
