# How the model evolved

All numbers come from the ML team's report [`ml/metrics.json`](../../ml/metrics.json) (5-fold cross-validation on 3209 sale listings after cleaning).

Steps 1–4 below describe the ML team's path to v1 (`ml/models/model_sale.joblib`, SHA-256 `246d7da5…`); the intermediate candidates were not saved and are not part of the project. Model v2 is described further down.

## Versions

| Step | Model | Median error | MAPE | Mean error | R² (log) | Error ≤ 15% |
|---|---|---|---|---|---|---|
| 1 | Ridge — linear regression, baseline | 18.8% | 28.7% | $44,392 | 0.710 | 41.7% |
| 2 | RandomForest — 400 trees | 12.9% | 21.1% | $31,495 | 0.824 | 55.5% |
| **3** | **LightGBM — 900 trees, gradient boosting** ✅ | **12.2%** | **20.4%** | **$30,100** | **0.832** | **58.1%** |
| 4 | RandomForest + LightGBM ensemble | 12.3% | 20.2% | $30,126 | 0.835 | 58.1% |

```
Median error, % (lower is better)
Ridge         ███████████████████  18.8
RandomForest  █████████████        12.9
LightGBM      ████████████         12.2   ← in the project
Ensemble      ████████████         12.3
```

- **1 → 2.** Trees find interactions a linear model cannot (the price per m² depends on the district, the effect of the floor on the number of floors): the error drops by a third.
- **2 → 3.** Boosting builds trees one after another, each fixing the previous ones' errors: another −0.7 pp, +2.5 pp of predictions within 15%; the model is 18 times smaller (2.8 MB vs 50.9 MB) and 10 times faster.
- **3 → 4.** The ensemble gave no gain (12.3% vs 12.2%) at twice the complexity — LightGBM was kept.

## The final model by property type

| Type | Median error | Mean error | R² (log) | Error ≤ 15% |
|---|---|---|---|---|
| Apartments | 10.5% | $14,847 | 0.885 | 65.2% |
| Houses | 22.7% | $74,423 | 0.746 | 34.2% |
| Plots | 43.1% | $132,419 | 0.502 | 19.3% |

The website estimates apartments and houses; the model knows plots too, but with this error they are not offered.

## What matters most to the model

| Feature | Share of importance (gain) |
|---|---|
| Area | 34.0% |
| Distance to the center | 18.1% |
| Plot, sotka | 9.9% |
| Rooms | 8.8% |
| Latitude / longitude | 5.6% / 3.6% |
| m² per room | 4.6% |
| Description length | 2.9% |
| Floors in the building | 2.2% |
| Tashkent / not Tashkent | 1.9% |
| Number of photos | 1.4% |

## Model v2 — district baseline (`ml/v2`)

v1 starts every estimate from the average over all listings and lets the features move it; the distance to the
center took most of the credit for what is really the difference between districts (district and distance are
strongly correlated, −0.61 on Tashkent apartments). v2 starts from the district:

```
price = typical price of an apartment / a house in this district × correction by LightGBM
```

- **The base is the district's typical price, not "price per m² × area".** The model learns how the price grows
  with the area — and that a square metre gets cheaper in big flats — instead of a fixed formula. The district's
  price per m² is one of its features. Same flat in Yashnobod: 40 m² → $64,399 ($1,610/m²), 65 m² → $87,539,
  90 m² → $106,749, 120 m² → $137,654 ($1,147/m²).
- **Distance to the center is local:** relative to the district's typical distance (and can only lower the price
  as it grows). The district itself already carries its share of the distance effect.
- District medians are shrunk towards the city and the whole dataset for districts with few listings
  (weight n / (n + 30)), computed inside each cross-validation fold.
- "Urgent" is not a feature. Keyword patterns are cleaner (a bare «ремонт» used to match «требует ремонта» too)
  and their direction is fixed by monotone constraints (renovation, furniture, parking, metro, first line can only
  raise the price; «без ремонта / коробка» can only lower it).
- Trained by `ml/v2/train_v2.py` on the **same unchanged dataset** (`ml/data/all_listings.csv`, SHA-256
  `13b36a35…`, read-only) with the same cleaning and the same 5 folds as v1; v1 is cross-validated alongside on
  those folds and reproduces the ML team's numbers exactly.

| | v1 | v2 |
|---|---|---|
| Median error, all | 12.2% | 12.2% |
| MAPE | **20.4%** | 20.8% |
| Mean error | **$30,100** | $30,378 |
| R² (log) | **0.832** | 0.824 |
| Error ≤ 15% | 58.1% | **58.4%** |
| Apartments, median error | 10.5% | **10.4%** |
| Tashkent apartments, median error | 10.2% | **9.9%** |
| Houses, median error | 22.7% | 22.7% |
| Plots, median error | **43.1%** | 44.8% |

The accuracy is the same as v1's (slightly better on apartments, slightly worse on the mean error); the gain is
the explanation. Tashkent apartments, mean effect on the price: location **±19% → ±12%** (distance alone ±11%);
the area is an explained factor instead of a hidden multiplier. v2's explanation starts from "the typical price
of such a property in this district" and does not repeat the district as a factor.

Both models are served by `ml/service`; the user picks one on the website (`POST /predict?model=v1|v2`). v1 stays
exactly as delivered. Report: [`ml/v2/metrics_v2.json`](../../ml/v2/metrics_v2.json); v2 files are pinned in
`ml/v2/MODEL_SHA256SUMS`.

## Next versions (the ML team's plan)

- more houses and plots (1000+ of each type) → separate models per type;
- renovation, building type, year built, distances to the metro and schools as separate fields (the website now sends them as text, see `docs/CONTRACT.md` §4);
- hyperparameter tuning (Optuna), comparison with CatBoost / XGBoost: −1–2 pp expected;
- retraining on fresh data every 1–3 months; a rent model once rent listings are collected.

A new model version enters the project only as a whole from the ML team: replace the files in `ml/`, update `ml/MODEL_SHA256SUMS` and add a row to the table above.
