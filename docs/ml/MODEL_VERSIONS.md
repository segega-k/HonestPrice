# How the model evolved

All numbers come from the training report [`ml/metrics.json`](../../ml/metrics.json) (5-fold cross-validation on 3209 sale listings after cleaning).

Steps 1–4 below describe the path to the main model (v1) (`ml/models/model_sale.joblib`, SHA-256 `246d7da5…`); the intermediate candidates were not saved and are not part of the project. The backup model (v2) is described further down.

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

## Backup model (v2) — main model + district model ensemble (`ml/v2`)

On the website: the main model is «Рыночная» / Market (v1, the default), the backup model «Районная» / Neighbourhood (v2).

v2 averages two models that make different mistakes:

```
log(price v2) = ½ · log(v1) + ½ · log(district model)
```

- **v1, the main model** — LightGBM, used exactly as it is (`ml/models/model_sale.joblib`).
- **District model** — starts from the typical price of an apartment / a house in the district and corrects it:
  - the base is the district's typical price, **not** "price per m² × area": the model learns how the price grows
    with the area and that a square metre gets cheaper in big flats (same flat in Yashnobod: 40 m² → $1,610/m²,
    120 m² → $1,147/m²);
  - the distance to the center is **local** — relative to the district's typical distance; the district itself
    already carries its share of it;
  - district medians are shrunk to the city / dataset for districts with few listings (weight n / (n + 30));
  - no "urgent" feature; cleaner keyword patterns with a fixed direction (renovation, furniture, parking, metro,
    first line can only raise the price, «без ремонта / коробка» only lower it).

Why an ensemble: each single LightGBM variant we tried (district baseline, nearest-neighbour price features,
stronger regularisation, separate models per property type) landed at the same ~12.2% on this data; the
average of v1 and the district model is the only change that beat v1 on **both** checks below. Averaging
different models is a standard way to cut the error on small tabular datasets.

Two checks, the same for every model:
- **random CV** — the same 5 folds as the main model's training (v1 reproduces their numbers exactly);
- **spatial CV** — 5 folds over ~1.5 km map cells, so the listings next to a test one are never in training
  (random folds can flatter models that learn from neighbours).

| | v1 | district model | **v2 (ensemble)** |
|---|---|---|---|
| Random CV: median error | 12.2% | 12.2% | **11.9%** |
| Random CV: MAPE | 20.4% | 20.8% | **20.2%** |
| Random CV: mean error | $30,100 | $30,378 | **$29,837** |
| Random CV: apartments / houses | 10.5% / 22.7% | 10.4% / 22.7% | **10.4% / 21.9%** |
| Spatial CV: median error | 13.2% | 13.3% | **12.8%** |
| Spatial CV: MAPE | 22.0% | 22.0% | **21.6%** |
| Spatial CV: mean error | $31,844 | $31,487 | **$31,012** |
| Spatial CV: apartments / houses | 11.5% / 25.0% | 11.7% / 22.9% | **11.3% / 23.6%** |

The gain is modest (−0.3…−0.4 pp median error, −$300…−$800 mean error) but consistent. The real limit is the
data: ~3,200 listings, 506 houses; more listings would help far more than another algorithm.

The explanation is the same ½ / ½ mix of both models' SHAP contributions, so it adds up exactly to the price;
it starts from "the typical price of such a property in this district". Trained by `ml/v2/train_v2.py` on the
**unchanged dataset** (SHA-256 `13b36a35…`, read-only, checked before and after). Report:
[`ml/v2/metrics_v2.json`](../../ml/v2/metrics_v2.json); v2 files are pinned in `ml/v2/MODEL_SHA256SUMS`.

## Next versions

- more houses and plots (1000+ of each type) → separate models per type;
- renovation, building type, year built, distances to the metro and schools as separate fields (the website now sends them as text, see `docs/CONTRACT.md` §4);
- hyperparameter tuning (Optuna), comparison with CatBoost / XGBoost: −1–2 pp expected;
- retraining on fresh data every 1–3 months; a rent model once rent listings are collected.

A new version of the main model enters the project only as a whole: replace the files in `ml/`, update `ml/MODEL_SHA256SUMS` and add a row to the table above.
