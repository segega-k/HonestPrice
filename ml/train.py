"""
Классическая ML-модель для оценки стоимости недвижимости (Узбекистан, salomuy.uz).
Без LLM / внешних API: scikit-learn + LightGBM.

Обучает отдельную модель на каждый deal_type, найденный в данных:
  sale -> цена продажи (USD), rent -> аренда в месяц (если такие строки есть).

Запуск:  python train.py all_listings.csv
Результат: models/model_<deal_type>.joblib + metrics.json
"""
import json
import re
import sys
from pathlib import Path

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import KFold, cross_val_predict
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

RANDOM_STATE = 42
TASHKENT_CENTER = (41.3111, 69.2797)  # Амир Темур сквер
MIN_ROWS = 200                        # меньше — модель не обучаем

# Ключевые слова в описании -> бинарные признаки (рус / узб)
TEXT_FLAGS = {
    "renovated": r"евроремонт|ремонт|ta'mir|tamir|таъмир",
    "furnished": r"мебел|mebel|техник",
    "new_building": r"новостро|жк |жилой комплекс|yangi bino|turar joy majmua",
    "no_repair": r"без ремонт|коробк|karobka|qora suvoq|чернов",
    "parking": r"парков|parking|гараж|garaj",
    "urgent": r"срочно|shoshilinch|tezda",
    "metro": r"метро|metro",
    "first_line": r"первая линия|1-я линия|birinchi qator",
}

NUM_FEATURES = [
    "area_m2", "land_area_sotka", "rooms", "floor", "total_floors",
    "floor_ratio", "is_first_floor", "is_last_floor", "area_per_room",
    "latitude", "longitude", "dist_center_km", "is_tashkent",
    "desc_len", "n_images",
] + [f"kw_{k}" for k in TEXT_FLAGS]
CAT_FEATURES = ["property_type", "city", "district_any"]


def haversine_km(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = map(np.radians, [lat1, lon1, lat2, lon2])
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * np.arcsin(np.sqrt(a))


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    """Признаки из сырых колонок объявления. Используется и при обучении, и в predict.py."""
    X = pd.DataFrame(index=df.index)
    for c in ["area_m2", "land_area_sotka", "rooms", "floor", "total_floors", "latitude", "longitude"]:
        X[c] = pd.to_numeric(df.get(c), errors="coerce")
    X["floor_ratio"] = X["floor"] / X["total_floors"]
    X["is_first_floor"] = (X["floor"] == 1).astype(float)
    X["is_last_floor"] = ((X["floor"] == X["total_floors"]) & X["floor"].notna()).astype(float)
    X["area_per_room"] = X["area_m2"] / X["rooms"].replace(0, np.nan)
    X["dist_center_km"] = haversine_km(X["latitude"], X["longitude"], *TASHKENT_CENTER)

    city = df.get("city", pd.Series("", index=df.index)).fillna("unknown").astype(str)
    X["is_tashkent"] = (city == "Toshkent").astype(float)
    X["city"] = city
    X["property_type"] = df.get("property_type", pd.Series("unknown", index=df.index)).fillna("unknown")
    dn = df.get("district_norm", pd.Series(np.nan, index=df.index))
    dr = df.get("district", pd.Series(np.nan, index=df.index))
    X["district_any"] = dn.fillna(dr).fillna("unknown").astype(str)

    desc = (df.get("title", "").fillna("") + " " + df.get("description", "").fillna("")).str.lower()
    X["desc_len"] = df.get("description", pd.Series("", index=df.index)).fillna("").str.len()
    for k, pat in TEXT_FLAGS.items():
        X[f"kw_{k}"] = desc.str.contains(pat, regex=True).astype(float)

    imgs = df.get("images", pd.Series("[]", index=df.index)).fillna("[]").astype(str)
    X["n_images"] = imgs.str.count("http")
    return X[NUM_FEATURES + CAT_FEATURES]


def clean(df: pd.DataFrame) -> pd.DataFrame:
    df = df.drop_duplicates(subset="listing_id").copy()
    df = df[df["price"] > 0]
    # Отсекаем явный мусор: квартиры с ценой за м² вне 1-99 перцентиля
    apt = df["property_type"].eq("apartment") & df["area_m2"].gt(0)
    ppm = df.loc[apt, "price"] / df.loc[apt, "area_m2"]
    lo, hi = ppm.quantile([0.01, 0.99])
    bad = ppm[(ppm < lo) | (ppm > hi)].index
    # И глобальные выбросы по цене
    plo, phi = df["price"].quantile([0.005, 0.995])
    df = df.drop(index=bad)
    return df[(df["price"] >= plo) & (df["price"] <= phi)]


def make_models():
    ohe = OneHotEncoder(handle_unknown="ignore", min_frequency=5)
    linear_pre = ColumnTransformer([
        ("num", Pipeline([("imp", SimpleImputer(strategy="median", add_indicator=True)),
                          ("sc", StandardScaler())]), NUM_FEATURES),
        ("cat", ohe, CAT_FEATURES),
    ])
    tree_pre = ColumnTransformer([
        ("num", SimpleImputer(strategy="median", add_indicator=True), NUM_FEATURES),
        ("cat", OneHotEncoder(handle_unknown="ignore", min_frequency=5), CAT_FEATURES),
    ])
    return {
        "Ridge (линейная)": Pipeline([("pre", linear_pre), ("m", Ridge(alpha=3.0))]),
        "RandomForest": Pipeline([("pre", tree_pre), ("m", RandomForestRegressor(
            n_estimators=400, min_samples_leaf=2, max_features=0.5, n_jobs=-1, random_state=RANDOM_STATE))]),
        "LightGBM": Pipeline([("pre", tree_pre), ("m", lgb.LGBMRegressor(
            n_estimators=900, learning_rate=0.03, num_leaves=31, min_child_samples=10,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
            random_state=RANDOM_STATE, verbose=-1))]),
    }


def metrics(y_true, y_pred):
    ape = np.abs(y_pred - y_true) / y_true
    return {
        "MAE_usd": float(mean_absolute_error(y_true, y_pred)),
        "MAPE_%": float(ape.mean() * 100),
        "MedianAPE_%": float(np.median(ape) * 100),
        "R2_log": float(r2_score(np.log(y_true), np.log(y_pred))),
        "within_15%_share": float((ape <= 0.15).mean() * 100),
    }


def train_for_deal(df: pd.DataFrame, deal: str, out_dir: Path) -> dict:
    df = clean(df)
    X, y = build_features(df), df["price"].values
    y_log = np.log(y)
    cv = KFold(5, shuffle=True, random_state=RANDOM_STATE)

    results, preds = {}, {}
    for name, model in make_models().items():
        p = np.exp(cross_val_predict(model, X, y_log, cv=cv, n_jobs=1))
        preds[name] = p
        results[name] = metrics(y, p)
        print(f"  {name:18s} MedAPE={results[name]['MedianAPE_%']:.1f}%  "
              f"MAPE={results[name]['MAPE_%']:.1f}%  R2(log)={results[name]['R2_log']:.3f}")

    # Ансамбль RF + LGBM (геометрическое среднее)
    ens = np.sqrt(preds["RandomForest"] * preds["LightGBM"])
    results["Ensemble RF+LGBM"] = metrics(y, ens)
    print(f"  {'Ensemble RF+LGBM':18s} MedAPE={results['Ensemble RF+LGBM']['MedianAPE_%']:.1f}%  "
          f"MAPE={results['Ensemble RF+LGBM']['MAPE_%']:.1f}%  R2(log)={results['Ensemble RF+LGBM']['R2_log']:.3f}")

    best = min(results, key=lambda k: results[k]["MedianAPE_%"])
    by_type = {t: metrics(y[m], (ens if best.startswith("Ensemble") else preds[best])[m])
               for t in df["property_type"].unique() if (m := (df["property_type"] == t).values).sum() > 20}

    # Финальное обучение на всех данных
    final = make_models()
    fitted = {k: final[k].fit(X, y_log) for k in (["RandomForest", "LightGBM"] if best.startswith("Ensemble") else [best])}
    # Интервал: эмпирические квантили ошибки в лог-шкале из CV
    best_pred = ens if best.startswith("Ensemble") else preds[best]
    resid = y_log - np.log(best_pred)
    interval = {"lo": float(np.quantile(resid, 0.10)), "hi": float(np.quantile(resid, 0.90))}

    out_dir.mkdir(exist_ok=True)
    joblib.dump({"deal_type": deal, "best": best, "models": fitted, "interval_log": interval,
                 "features": NUM_FEATURES + CAT_FEATURES}, out_dir / f"model_{deal}.joblib")

    # Важность признаков LightGBM
    lgbm = fitted.get("LightGBM") or make_models()["LightGBM"].fit(X, y_log)
    names = lgbm.named_steps["pre"].get_feature_names_out()
    imp = pd.Series(lgbm.named_steps["m"].booster_.feature_importance("gain"), index=names)
    imp = (imp / imp.sum() * 100).sort_values(ascending=False).head(15).round(1)

    pd.DataFrame({"listing_id": df["listing_id"], "property_type": df["property_type"],
                  "price": y, "predicted": best_pred.round(0)}).to_csv(out_dir / f"cv_predictions_{deal}.csv", index=False)
    return {"rows_after_cleaning": int(len(df)), "cv_5fold": results, "best_model": best,
            "best_by_property_type": by_type, "interval_80pct_log": interval,
            "top_features_gain_%": {re.sub(r"^\w+__", "", k): v for k, v in imp.items()}}


def main(path):
    raw = pd.read_csv(path)
    out = Path("models")
    report = {}
    for deal, part in raw.groupby("deal_type"):
        print(f"\n=== deal_type = {deal}: {len(part)} строк ===")
        if len(part) < MIN_ROWS:
            print(f"  мало данных (< {MIN_ROWS}), пропускаю")
            continue
        report[deal] = train_for_deal(part, deal, out)
    if "rent" not in report:
        print("\n[!] В данных нет объявлений аренды (deal_type=rent) — модель аренды не обучена.")
    Path("metrics.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "all_listings.csv")
