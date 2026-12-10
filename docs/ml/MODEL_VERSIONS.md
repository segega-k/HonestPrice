# How the model evolved

All numbers come from the ML team's report [`ml/metrics.json`](../../ml/metrics.json) (5-fold cross-validation on 3209 sale listings after cleaning).

This page only describes the path taken: the project holds one model — the final LightGBM (`ml/models/model_sale.joblib`, SHA-256 `246d7da5…`); the intermediate candidates were not saved and are not part of the project.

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

## Next versions (the ML team's plan)

- more houses and plots (1000+ of each type) → separate models per type;
- renovation, building type, year built, distances to the metro and schools as separate fields (the website now sends them as text, see `docs/CONTRACT.md` §4);
- hyperparameter tuning (Optuna), comparison with CatBoost / XGBoost: −1–2 pp expected;
- retraining on fresh data every 1–3 months; a rent model once rent listings are collected.

A new model version enters the project only as a whole from the ML team: replace the files in `ml/`, update `ml/MODEL_SHA256SUMS` and add a row to the table above.
