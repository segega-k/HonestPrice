# HonestPrice contract v0.12

**Market: sale and purchase of residential property in Tashkent.** All prices are for the whole property, in USD.

| Version | Changes |
|---|---|
| v0.12 | model choice: `model: 'v1' \| 'v2'` in the estimate request (default `v1`; website names: «Рыночная» / «Районная», Market / Neighbourhood); model v2 = v1 + district model ensemble (`ml/v2`); `model_id` and `explanation.base_scope` in the response |
| v0.11 | the main model is integrated (`ml/`): `ModelFeatures` = listing columns; everything else from the form and all distances go into the `description` text; "Description" field in the form; explanation factors `FACTOR_KEYS`; house area up to 2000 m² |
| v0.10 | hospitals layer and nearest hospital (`nearest_hospital`, `/geo/pois?kind=hospital`) |
| v0.9 | markets layer and nearest market (`nearest_market`, `/geo/pois?kind=market`); more shopping malls |
| v0.8 | nearest school, mall and major road; school and mall layers; road network for the "Roads" map mode |
| v0.7 | building year and floors from the Age Tashkent map (`year_source`); year on every building (`/geo/buildings`) |
| v0.6 | address search, map layers (metro stations, district boundaries); the nearest metro station got coordinates |
| v0.5 | rent replaced by sale; ML service removed from the repo (built separately); price per m² added |
| v0.4 | elevator added; layout moved to the extra parameters |
| v0.3 | plot area (sotka) for houses |
| v0.2 | "Apartment / House" and layout added; "who rents out" and the appliance list removed |

The source of truth in code is [`shared/contract.ts`](../shared/contract.ts): it describes both the frontend API and `ModelFeatures` / `Prediction` for the ML service. Server-side request validation: `backend/src/estimate/estimate.dto.ts`. Any contract change: edit these files in one PR and bump `CONTRACT_VERSION`.

```
[React]  --EstimateRequest-->  [NestJS]  --ModelFeatures-->  [ml/service → main / backup model]
  map + form                    validation, geo enrichment,        price + SHAP explanation
                                listing text for the model
         <--EstimateResponse--  rate, verdict, labels   <--Prediction--
```

---

## 1. What the user enters

The form starts with the "Apartment / House" switch. Required fields, renovation, furniture and the description are visible at once; the rest is under "Extra parameters". An empty field = `null` ("not sure").

| Field | Code | Values | Required | Applies to |
|---|---|---|---|---|
| Property type | `property_type` | apartment / house | **yes** | all |
| Point on the map | `location` | lat, lon | **yes** | all |
| Rooms | `rooms` | 1–10 | **yes** | all |
| Total area | `total_area` | apartment 10–500 m², house 10–2000 m²; at least 8 m² per room | **yes** | all |
| Floor | `floor` | 1–60, ≤ floors in the building | **yes** | apartment |
| Floors in the building | `floors_total` | 1–60 | **yes** | all |
| Plot area | `land_area` | 0.5–100 sotka (1 sotka = 100 m²) | no | house |
| Renovation | `renovation` | needs repair / cosmetic / euro renovation / designer | no | all |
| Furniture | `furnishing` | none / partly / fully | no | all |
| Description | `description` | free text, up to 2000 characters | no | all |
| *Extra parameters:* | | | | |
| Wall material | `building_type` | panel / brick / monolithic / block / other | no | all |
| Year built | `year_built` | 1900–2030 | no | all |
| New building | `is_new_building` | yes / no | no | apartment |
| Elevator | `has_elevator` | yes / no | no | apartment |
| Parking | `has_parking` | yes / no | no | all |
| First line (faces a main road) | `is_first_line` | yes / no | no | house |
| Layout | `layout` | studio / euro-2 / euro-3 / euro-4 / separate / adjoining / adjoining-separate / multi-level / small-family flat | no | apartment |
| Living area | `living_area` | 5–1500 m² | no | all |
| Kitchen | `kitchen_area` | 2–100 m² | no | all |
| Bathroom | `bathroom_type` | separate / combined | no | all |
| Bathrooms | `bathrooms_count` | 1–5 | no | all |
| Balcony | `balcony` | none / balcony / loggia | no | apartment |
| Offered price | `offered_price` | amount + USD/UZS | no | all (not a model input, used for the verdict) |
| Pricing model | `model` | `v1` «Рыночная» (default) / `v2` «Районная» | no | all (which model estimates; the website remembers the choice, default `v1`) |

Rules (violation → `400`):
- studio = 1 room, euro-2 = 2, euro-3 = 3, euro-4 = 4 (the UI sets the room count itself);
- floor ≤ floors in the building; living area + kitchen ≤ total area; total area ≥ 8 m² per room; an apartment is at most 500 m²;
- a point outside the 13 districts of Tashkent → `422`.

## 2. What the backend finds out itself

| Value | How | Source |
|---|---|---|
| `district` | the point is inside the district polygon | `data/reference/districts.geojson` (OSM) |
| `nearest_metro` | the closest of 49 stations, straight line (haversine) | `data/reference/metro_stations.json` (OSM) |
| `distance_to_center_km` | to Amir Temur square (41.31108, 69.27966) | constant |
| `address` | reverse geocoding; for buildings without a street the quarter stands in for it («Гульабад (Ц-26), дом 3») | OSM Nominatim |
| `year_built`, `floors_total` (prefilled in the form, editable) | the building under the point: first the Age Tashkent map (`data_uz`, `floors`), then OSM tags `start_date`, `building:levels`. A year is taken only if the point is inside the building outline and the year is 1800–now; otherwise `null` | WFS age.tashkent.uz (Tashkent khokimiyat), Nominatim |
| `nearest_school`, `nearest_mall`, `nearest_market`, `nearest_hospital` | closest, straight line | `data/reference/schools.json`, `malls.json`, `markets.json`, `hospitals.json` (OSM) |
| `nearest_major_road` | distance to the closest trunk / primary / secondary road | `data/reference/roads.geojson` (OSM) |
| `is_new_building` | if not given but the year is known: age ≤ 5 years | inferred |
| USD/UZS rate | Central Bank API, cached for 6 h | cbu.uz |

Everything the backend filled in itself is listed in `derived_fields` (possible values: `year_built`, `is_new_building`).

> A year found on the map is only prefilled in the form: the model gets what ends up in `year_built`. The distances to the metro, school, mall, bazaar, hospital, road and the center reach the model **as text** in `description` (§4); `ModelFeatures` has no separate fields for them. The map layers are for the website only.

## 3. Frontend API (`/api/v1`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/options` | all value lists with Russian labels (the frontend translates them to English) |
| GET | `/geo/lookup?lat=&lon=` | after a click on the map: address, district, nearby places, building data |
| GET | `/geo/search?q=` | address search within Tashkent (3–200 characters, up to 5 results: `label`, `lat`, `lon`) |
| GET | `/geo/metro` | all metro stations for the map layer (`name`, `lat`, `lon`) |
| GET | `/geo/districts` | district boundaries (GeoJSON, `properties: { code, name }`) for the district highlight |
| GET | `/geo/buildings?x=&y=` | buildings with a known year in a z=17 tile (`year`, `floors`, `center`, `outline`) — year labels on the map |
| GET | `/geo/pois?kind=school\|mall\|market\|hospital` | all schools, shopping malls, markets or hospitals for the map layers |
| GET | `/geo/roads` | major roads (GeoJSON, OSM road class); used for the distance to the nearest major road |
| POST | `/estimate` | `EstimateRequest` → `EstimateResponse` |
| GET | `/health` | status of the backend and the ML service |

`/estimate` response:
- `estimate`: `price_usd`, `price_uzs`, `price_per_m2_usd`, `low_usd`, `high_usd`;
- `offer_check` (if an offered price was sent): `offered_usd`, `diff_usd`, `diff_percent`, `verdict` — `below_market` (below `low_usd`) / `fair` / `above_market` (above `high_usd`);
- `explanation`: `base_usd`, `base_scope` (`market` — the average over all listings, v1; `district` — the typical price of such a property in its district, v2) and `factors[]` (`feature`, `label`, `value`, `impact_usd`);
- `location`, `derived_fields`, `model_id`, `model_version`, `currency_rate`.

Map modes (frontend only, nothing is sent to the backend or the model): "Standard" (OSM), "Roads" — live traffic from Yandex Maps on a Yandex map (JavaScript API 2.1; needs `VITE_YANDEX_MAPS_API_KEY`, without it the map is greyed out with a notice), "Building years" (Age Tashkent). Average congestion by time of day around a building is not available: the Yandex API gives only rendered traffic and the city-wide score.

Error codes: `400` — invalid data, `422` — point outside Tashkent, `429` — too many requests, `502` — the ML service returned a response that breaks the contract (see §4), `503` — the ML service is unavailable.

## 4. ML service and model

The main model (v1) is LightGBM trained on 3291 sale listings from salomuy.uz (`ml/`). **The main model and its training code are never changed** — `ml/models/model_sale.joblib`, `ml/train.py`, `ml/predict.py`, `ml/metrics.json`, the dataset `ml/data/`; their SHA-256 are pinned in `ml/MODEL_SHA256SUMS`, the service does not start and the tests fail if a file changes. The backend and the frontend are adapted to the model, not the other way round.

`ml/service` is an HTTP wrapper (FastAPI) around the model; its address is the backend's `ML_SERVICE_URL` (default `http://localhost:8000`):

- `POST /predict?model=v1|v2` — body `ModelFeatures`, response `Prediction` (default `v1`);
- `GET /health` — `{ "status": "ok", "model_version": "LightGBM sale · 246d7da5", "model_sha256": "…", "models": { "v1": …, "v2": … } }`;
- `GET /models` — `[{ id, version, median_error_pct: { apartment, house } }]`;
- `GET /model` — the training report `metrics.json` (model comparison, accuracy by type).

Two models share the same input (`ModelFeatures`) and output (`Prediction`):

| `model` | What it is | Base of the explanation |
|---|---|---|
| `v1` | main model: LightGBM, `ml/models/model_sale.joblib`, unchanged | average over all listings (`base_scope: market`) |
| `v2` | backup model, ensemble: ½ · log(v1) + ½ · log(district model — the district's typical price × LightGBM correction, `ml/v2/models/model_sale_v2.joblib`); trained on the same unchanged dataset | typical price of such a property in its district (`base_scope: district`); the district is not repeated as a factor |

Comparison and how v2 works: [`docs/ml/MODEL_VERSIONS.md`](ml/MODEL_VERSIONS.md).

### What the model gets

The model reads listing columns (as in `ml/data/all_listings.csv`); the training code's `train.build_features` turns them into features:

| `ModelFeatures` | From |
|---|---|
| `property_type` | property type |
| `area_m2` | total area |
| `land_area_sotka` | plot, sotka (`null` for an apartment) |
| `rooms` | rooms |
| `floor` | floor (`null` for a house) |
| `total_floors` | floors in the building |
| `latitude`, `longitude` | point on the map |
| `city` | always `"Toshkent"` |
| `district_norm` | district in Russian, as in the dataset: «Юнусабадский район» |
| `title` | always `""` |
| `description` | **listing text**: the user's description + everything else from the form and the map |

The model has no columns for anything else, but it looks for words in the listing text (`TEXT_FLAGS` in `ml/train.py`: renovation, furniture, new building, bare walls, parking, metro, "urgent", "first line") and uses its length. So the backend (`backend/src/estimate/listing-text.ts`) writes into `description`, after the user's text:

- renovation, furniture, new building, wall material, year built, elevator, parking, first line (houses), layout, living area and kitchen, bathroom, balcony — as sentences the way sellers write them («Евроремонт.», «Полностью с мебелью.», «Кирпичный дом.»);
- every distance: metro, school, mall, bazaar, hospital, major road, city center.

The wording makes a word switch a model flag on only when it is true: negatives do not contain the positive word («не меблирована», «машиноместа нет», «вторичный фонд»), a metro station farther than 1.5 km is called «станция», not «метро», and a place name containing a word from the model's vocabulary (e.g. «Школа робототехники» → «техник») is left out. `listing-text.spec.ts` checks the patterns against `ml/train.py`.

The model also uses the number of photos of a listing (`n_images`); an estimate has none, so the service substitutes the dataset's typical value (median: 8 for apartments and houses).

Example `ModelFeatures`:
```json
{
  "property_type": "apartment", "area_m2": 65, "land_area_sotka": null, "rooms": 2,
  "floor": 3, "total_floors": 4, "latitude": 41.3566, "longitude": 69.2897,
  "city": "Toshkent", "district_norm": "Юнусабадский район", "title": "",
  "description": "Вид на парк.\nЕвроремонт. Полностью с мебелью. Год постройки: 2012. Рядом: метро «Минор» — 390 м; школа «Школа № 9» — 170 м; …; до центра города — 2,0 км."
}
```

### What the model returns

```json
{ "price_usd": 89137, "low_usd": 67763, "high_usd": 117857, "base_usd": 96638,
  "contributions": [{ "feature": "location", "impact_usd": 13925 }, { "feature": "area", "impact_usd": -10495 }],
  "model_version": "LightGBM sale · 246d7da5", "model_id": "v1", "base_scope": "market" }
```

- The price is computed as in `ml/predict.py`: `exp` of the model's prediction of log(price); `low_usd`/`high_usd` — the 80% interval from cross-validation errors.
- The explanation — LightGBM contributions (SHAP, in log price) grouped into the factors `FACTOR_KEYS` (`area`, `land_area`, `rooms`, `floor`, `location`, `district`, `property_type`, `renovation`, `furnishing`, `new_building`, `parking`, `metro`, `urgent`, `first_line`, `listing`) and converted to dollars one by one, biggest first: `base_usd + Σ impact_usd = price_usd` exactly.
- The backend checks the response (`validatePrediction`) and returns `502` if it is broken.
- In `EstimateResponse.explanation` the user sees only factors about what the form asks. The effects of the rest — urgent sale and the listing text itself (`urgent`, `listing`), first line for an apartment, new building for a house — are summed into one factor `other` («Прочие факторы», always last), so the factors still add up to the price.

Accuracy (5-fold CV, training report): apartments — median error 10.5%, houses — 22.7%. How the model was chosen: [`docs/ml/MODEL_VERSIONS.md`](ml/MODEL_VERSIONS.md).

## 5. Dataset

`ml/data/all_listings.csv` (the same data in `all_listings.json`): 3291 sale listings from salomuy.uz — 2603 apartments, 506 houses, 182 plots; 69% in Tashkent. Columns: `property_type, price (USD), area_m2, land_area_sotka, rooms, floor, total_floors, address, district, district_norm, city, latitude, longitude, title, description, images, published_at, …`. Retraining: `cd ml && python train.py data/all_listings.csv` (writes new `models/` and `metrics.json`; then `ml/MODEL_SHA256SUMS` must be updated).

## 6. Open questions
- [ ] Geocoder: Nominatim (free) or Yandex (more accurate, needs a key).
- [ ] Points outside the 13 districts: refuse (as now) or accept with a warning.
