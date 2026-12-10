"""
Предсказание стоимости по обученной модели.

Пример:
  python predict.py --deal sale --type apartment --area 65 --rooms 2 --floor 5 \
      --total-floors 9 --lat 41.33 --lon 69.33 --city Toshkent --district "Юнусабадский район"

  python predict.py --deal sale --csv new_listings.csv   # пакетно, колонки как в all_listings.csv
"""
import argparse

import joblib
import numpy as np
import pandas as pd

from train import build_features


def predict_df(df: pd.DataFrame, deal: str = "sale") -> pd.DataFrame:
    bundle = joblib.load(f"models/model_{deal}.joblib")
    X = build_features(df)
    logs = np.mean([m.predict(X) for m in bundle["models"].values()], axis=0)
    iv = bundle["interval_log"]
    return pd.DataFrame({"predicted_usd": np.exp(logs).round(0),
                         "low_usd": np.exp(logs + iv["lo"]).round(0),
                         "high_usd": np.exp(logs + iv["hi"]).round(0)}, index=df.index)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--deal", default="sale", help="sale или rent (если модель аренды обучена)")
    ap.add_argument("--csv")
    ap.add_argument("--type", default="apartment", choices=["apartment", "house", "land"])
    ap.add_argument("--area", type=float); ap.add_argument("--land", type=float, help="участок, соток")
    ap.add_argument("--rooms", type=float); ap.add_argument("--floor", type=float)
    ap.add_argument("--total-floors", type=float)
    ap.add_argument("--lat", type=float, default=41.3111); ap.add_argument("--lon", type=float, default=69.2797)
    ap.add_argument("--city", default="Toshkent"); ap.add_argument("--district")
    ap.add_argument("--description", default="")
    a = ap.parse_args()

    if a.csv:
        df = pd.read_csv(a.csv)
        out = pd.concat([df, predict_df(df, a.deal)], axis=1)
        out.to_csv("predictions.csv", index=False)
        print(f"Сохранено predictions.csv ({len(out)} строк)")
    else:
        df = pd.DataFrame([{"property_type": a.type, "area_m2": a.area, "land_area_sotka": a.land,
                            "rooms": a.rooms, "floor": a.floor, "total_floors": a.total_floors,
                            "latitude": a.lat, "longitude": a.lon, "city": a.city,
                            "district_norm": a.district, "description": a.description, "title": ""}])
        r = predict_df(df, a.deal).iloc[0]
        print(f"Оценка: ${r.predicted_usd:,.0f}   (80% интервал: ${r.low_usd:,.0f} – ${r.high_usd:,.0f})")
