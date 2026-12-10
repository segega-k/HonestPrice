# HonestPrice

**Fair market price of an apartment or a house in Tashkent.** Pick the place on the map, describe the property —
HonestPrice estimates its sale price with a machine-learning model trained on real listings, shows the market
range, explains which factors raise or lower the price and tells whether a price you were offered is fair.

University AI project. Map and geo data © OpenStreetMap contributors (ODbL).

---

## Features

**Estimate**
- Sale price in USD and UZS (Central Bank of Uzbekistan rate), price per m², 80% market range.
- "Why this price": the model's own explanation (SHAP) — location, area, rooms, district, renovation, furniture…
  each with its effect in dollars; the effects add up exactly to the price.
- Offered price check: below market / within market / above market, with the difference in USD and %.
- Apartments and houses: rooms, area, floor, floors, plot (sotka), renovation, furniture, wall material, year built,
  new building, elevator, parking, layout (studio, euro-2…), living area, kitchen, bathrooms, balcony.
- Free-text description: the model was trained on listing texts and reads words like «евроремонт», «новостройка».
- Two pricing models to choose from (switch above the estimate button, remembered in the browser):
  **Market** (v1, the default) — the ML team's model: compares the property with all sale listings, starting from
  the market average; **Neighbourhood** (v2) — the average of v1 and a district model that starts from the typical
  price of such a property in its district; slightly more accurate than v1 on both random and spatial
  cross-validation — see `docs/ml/MODEL_VERSIONS.md`.
- The report opens in a dialog: a spinner while the price is calculated, then an animated reveal — the average
  values first, the factors filling in one by one from the top while the dollar / percent counters and the price
  run to the result, and finally the verdict on the offered price slides in above the charts.
- Estimate history (button next to the address search): every estimate is kept in this browser; reopen its
  report, put its point and answers back into the form, remove one or clear all.
- "Reset" under the estimate button empties the form (the point on the map stays); the extra parameters open and
  close with an animation.
- Client- and server-side validation with clear messages.

**Map**
- Click a building or search an address (OpenStreetMap Nominatim, limited to Tashkent).
- Location card: address, district, distance to the center, building year and floors, and the nearest
  metro station, school, shopping mall, bazaar, hospital and major road with distances.
- The building's year and floors are prefilled from the Tashkent khokimiyat's building-age map
  (Age Tashkent), marked "Detected automatically"; the user can edit them.
- The selected district is outlined; it stays outlined while you click around inside it.
- Map layers: metro, schools, malls, markets, hospitals — with a dashed line and distance to the nearest one.
- Map views: **Standard** (OSM), **Roads** — live traffic from Yandex Maps (needs a key, see below),
  **Building years** — the Age Tashkent map with a year label on every building when zoomed in.

**Interface**
- Russian / English, light / dark theme (follows the system until chosen) — switches at the bottom of the form.
- Works on narrow screens; keyboard and screen-reader friendly form.

## Architecture

```
frontend/  React 19 + Vite + Leaflet ──/api──▶ backend/  NestJS 11 ──POST /predict──▶ ml/service  FastAPI
           map, form, result                   validation, geo enrichment,            the ML team's LightGBM
                                               listing text for the model,            model (unchanged)
                                               currency, verdict
```

```
frontend/         React app (map on the left, form and result on the right)
backend/          NestJS API: /api/v1 (Swagger UI: /api/docs)
shared/           contract.ts — the single source of truth for all API and model types
ml/               the ML team's work as delivered: model, training code, metrics, dataset (never edited)
ml/v2/            model v2 (v1 + district model ensemble): features, training script, model, report
ml/service/       HTTP service around both models (FastAPI) + its tests
data/reference/   metro, districts, schools, malls, markets, hospitals, roads (OpenStreetMap)
scripts/          build_reference_data.py — regenerates data/reference from OpenStreetMap
docs/CONTRACT.md  the API / data contract — read this first
docs/ml/          how the model was chosen and how it evolved
```

### The model

`ml/` holds the ML team's LightGBM model trained on 3291 sale listings from salomuy.uz (median error: 10.5% for
apartments, 22.7% for houses). Its files are never edited: their SHA-256 are pinned in `ml/MODEL_SHA256SUMS`, the
service refuses to start and the tests fail if any of them changes. The rest of the system is adapted to the model:
the model reads listing columns (area, rooms, floors, coordinates, district) and the listing text, so the backend
writes everything else from the form and all the distances into that text (`backend/src/estimate/listing-text.ts`).
Details: [`docs/CONTRACT.md`](docs/CONTRACT.md) §4, [`docs/ml/MODEL_VERSIONS.md`](docs/ml/MODEL_VERSIONS.md).

Model v2 (`ml/v2`, «Neighbourhood» on the website) is ours: the average of v1 and a district model trained on the
same dataset, which is only read, never changed (median error 11.9% vs v1's 12.2% on random CV, 12.8% vs 13.2% on
spatial CV). Retrain it with `cd ml && python -m v2.train_v2` (writes only into `ml/v2/`; then update
`ml/v2/MODEL_SHA256SUMS`). v1 is used by default, by the API (no `model` field) and by the website.

---

## Run locally (development)

Requirements: **Node.js 22** (20+ works), **Python 3.12**, Git.

```bash
git clone https://github.com/segega-k/HonestPrice.git
cd HonestPrice

# 1. JavaScript dependencies
npm install                      # root: concurrently
npm run install:all              # npm ci in backend/ and frontend/

# 2. ML service (separate terminal)
cd ml
python -m venv .venv
.venv/Scripts/activate           # Windows;  Linux/macOS: source .venv/bin/activate
pip install -r service/requirements-dev.txt
uvicorn service.app:app --port 8000
cd ..

# 3. Configuration
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local    # put the Yandex Maps key here (optional)

# 4. Backend (:3000) + frontend (:5173)
npm run dev
```

Open http://localhost:5173. Health: http://localhost:3000/api/v1/health (shows the ML service and model version too).
Without the ML service the map and the location card work, the estimate returns 503.

| Command (repo root) | What it does |
|---|---|
| `npm run dev` | backend (watch) + frontend dev server (proxies `/api` to :3000) |
| `npm run build` | builds `backend/dist` and `frontend/dist` |
| `npm run typecheck` | TypeScript checks of backend and frontend |
| `npm test` | backend unit + e2e tests |
| `cd ml && python -m pytest service` | ML service tests: files untouched, same price as the ML team's `predict.py`, explanation adds up |

---

## Deploy

### Docker Compose (one server)

Requirements: Docker 24+ with the Compose plugin.

```bash
git clone https://github.com/segega-k/HonestPrice.git
cd HonestPrice
cp .env.example .env            # set YANDEX_MAPS_API_KEY (optional) and the host ports
docker compose up -d --build
```

| Service | Image | Port | What it is |
|---|---|---|---|
| `frontend` | `frontend/Dockerfile` (nginx) | `FRONTEND_PORT`, default 8080 | the built React app; proxies `/api` to the backend |
| `backend` | `backend/Dockerfile` (Node 22) | `BACKEND_PORT`, default 3000 | the API; talks to `ml` at `http://ml:8000` |
| `ml` | `ml/Dockerfile` (Python 3.12) | `ML_PORT`, default 8000 | the model service |

The services start in order (`ml` → `backend` → `frontend`) once each health check passes. Open
`http://<server>:8080`. Logs: `docker compose logs -f backend`. Update: `git pull && docker compose up -d --build`.

The backend and frontend images use the **repository root** as build context (they need `shared/` and
`data/reference/`); the ML image uses `ml/`.

### Production checklist

1. **HTTPS and a domain.** Put a reverse proxy (Caddy, nginx, Traefik) with TLS in front of the `frontend`
   container and expose only it; the backend and ML ports do not need to be public (remove their `ports:` in
   `docker-compose.yml`, or bind them to `127.0.0.1`).
2. **CORS.** Set `CORS_ORIGIN` to your site's origin, e.g. `https://honestprice.example.com`.
3. **Real client IPs for rate limiting.** Behind a proxy set `TRUST_PROXY=1` (number of proxies in front).
4. **Yandex Maps key.** Build the frontend with `YANDEX_MAPS_API_KEY` and restrict the key to your domain
   (see the next section). The key is baked into the frontend at build time — rebuild after changing it.
5. **Nominatim.** The public server allows 1 request/s; set `GEOCODER_USER_AGENT` to identify your deployment
   (with a contact), or point `NOMINATIM_URL` to your own instance for heavier traffic.
6. **Updates of the model** come only from the ML team as a whole: replace the files in `ml/`, update
   `ml/MODEL_SHA256SUMS`, rebuild the `ml` image.

### Environment variables

Backend (`backend/.env`, or the `backend.environment` section of `docker-compose.yml`):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `ML_SERVICE_URL` | `http://localhost:8000` | ML service (compose: `http://ml:8000`) |
| `ML_TIMEOUT_MS` | `5000` | timeout of a model request |
| `REFERENCE_DATA_DIR` | `../data/reference` | geo reference data (Docker: `/app/data/reference`) |
| `GEOCODER_ENABLED` | `true` | address lookup and search via Nominatim |
| `NOMINATIM_URL` | `https://nominatim.openstreetmap.org` | Nominatim server (policy: max 1 req/s) |
| `GEOCODER_USER_AGENT` | `HonestPrice/0.1 (university project)` | User-Agent sent to Nominatim |
| `BUILDING_AGE_ENABLED` | `true` | building year / floors from the Age Tashkent map |
| `AGE_TASHKENT_WFS_URL` | `https://maps.tashkent.uz/agemaps/geoserver/age_tashkent/ows` | Age Tashkent WFS |
| `FALLBACK_USD_UZS` | `12100` | USD→UZS rate when cbu.uz is unreachable |
| `CORS_ORIGIN` | `http://localhost:5173` | allowed origins, comma-separated |
| `TRUST_PROXY` | — | Express "trust proxy" behind a reverse proxy |

Frontend (`frontend/.env.local`; build argument in Docker):

| Variable | Description |
|---|---|
| `VITE_YANDEX_MAPS_API_KEY` | Yandex Maps JavaScript API key for live traffic in the Roads mode (optional) |

Docker Compose (root `.env`, see `.env.example`): `YANDEX_MAPS_API_KEY`, `FRONTEND_PORT`, `BACKEND_PORT`, `ML_PORT`.

`.env` and `.env.*` files are ignored by git and Docker (except the `.env.example` templates): **never commit keys.**

---

## Yandex Maps API key

The **Roads** map view shows live traffic from Yandex Maps. Yandex allows its traffic data only on a Yandex map,
so in this view the basemap is a Yandex map (JavaScript API 2.1) with our layers on top. Without a key the view
is greyed out with a notice; everything else works.

How to get a key:

1. Sign in with a Yandex ID at the [Developer Dashboard](https://developer.tech.yandex.ru/services/).
2. Click **Connect APIs** and choose **JavaScript API and HTTP Geocoder**.
3. Fill in the form (project name, website) and accept the terms. The free plan covers a study project; check the
   current limits and terms on the [JavaScript API page](https://yandex.ru/maps-api/products/js-api).
4. Copy the key from the dashboard. A new key may take up to ~15 minutes to start working.
5. **Restrict it:** in the key's settings add the allowed **HTTP Referer** values — your domain(s), e.g.
   `honestprice.example.com`, and `localhost` for development. The key is visible in the browser (every
   JavaScript map key is), so the referer restriction is what keeps others from using it.
6. Put it into the configuration:
   - development: `frontend/.env.local` → `VITE_YANDEX_MAPS_API_KEY=<key>`, then restart `npm run dev`;
   - Docker: root `.env` → `YANDEX_MAPS_API_KEY=<key>`, then `docker compose up -d --build frontend`.

What the Roads view shows: the current traffic on the map (green — free flow, yellow — slow, red — heavy,
dark red — standstill) and the city traffic score (0–10). Average congestion by time of day around a building
is not shown: the Yandex API provides only the rendered traffic layer and the city-wide score, not per-street
numbers.

---

## Data

| Data | Source | Refresh |
|---|---|---|
| Metro, districts, schools, malls, markets, hospitals, major roads | OpenStreetMap (Overpass API) | `python scripts/build_reference_data.py` |
| Addresses | OpenStreetMap Nominatim | live |
| Building year and floors | Age Tashkent (Tashkent khokimiyat GeoServer) | live |
| USD/UZS rate | Central Bank of Uzbekistan (cbu.uz) | live, cached 6 h |
| Live traffic | Yandex Maps | live |
| Model training data | salomuy.uz listings, `ml/data/` | from the ML team |

## Contract

The single source of truth for all types is [`shared/contract.ts`](shared/contract.ts) (imported by the backend
directly and by the frontend via the `@contract` alias); the human-readable description is
[`docs/CONTRACT.md`](docs/CONTRACT.md). Any contract change: edit both in one PR and bump `CONTRACT_VERSION`.

## CI

GitHub Actions (`.github/workflows/ci.yml`) on every push / PR to `main`: backend typecheck, unit and e2e tests,
build; frontend typecheck and build; ML service tests.
