# HonestPrice

AI-based residential property price estimator for Tashkent (sale / purchase of apartments and houses).

```
frontend/        React + Vite + Leaflet — map on the left, property form on the right, result + explanation
backend/         NestJS — validation, geo enrichment (district, metro, address), currency, calls the ML service
shared/          contract.ts — API types for frontend/backend AND the backend→ML contract (ModelFeatures / Prediction)
ml/              the ML team's model (LightGBM, unchanged) + dataset; ml/service — FastAPI wrapper (POST /predict)
data/reference/  metro stations + district polygons (OpenStreetMap)
scripts/         build_reference_data.py — regenerates data/reference
docs/CONTRACT.md — the API / data contract (read this first)
```

## Contract

The single source of truth is [`shared/contract.ts`](shared/contract.ts) (imported by the backend directly and by the
frontend via the `@contract` alias). The human-readable description is [`docs/CONTRACT.md`](docs/CONTRACT.md).
Any contract change: edit both in one PR and bump `CONTRACT_VERSION`.

## ML model and service

`ml/` holds the ML team's work **as delivered** — the trained LightGBM model (`models/model_sale.joblib`), its code
(`train.py`, `predict.py`, `README.md`), the cross-validation report (`metrics.json`) and the dataset (`data/`).
These files are never edited: their SHA-256 are pinned in `ml/MODEL_SHA256SUMS`, the service refuses to start and
the tests fail if any of them changes. The backend and the frontend are adapted to the model, not the other way round.

`ml/service` wraps the model in HTTP: `POST /predict` (ModelFeatures → Prediction), `GET /health`, `GET /model`
(see docs/CONTRACT.md §4). The backend reaches it via `ML_SERVICE_URL`; without it `/api/v1/estimate` returns 503,
everything else (map, address, district, metro) works.

```bash
cd ml
python -m venv .venv && .venv/Scripts/activate        # Linux/macOS: source .venv/bin/activate
pip install -r service/requirements-dev.txt          # scikit-learn 1.9.1 — the version the model was saved with
uvicorn service.app:app --port 8000                  # the ML service
python -m pytest service                             # tests: files untouched, same price as predict.py, …
```

Model accuracy and how it was chosen: [`docs/ml/MODEL_VERSIONS.md`](docs/ml/MODEL_VERSIONS.md).


## Quick start (local)

Requirements: Node 22 (20+ works), Python 3.12 for the ML service.

```bash
npm install                     # root: installs `concurrently`
npm run install:all             # npm ci in backend/ and frontend/
cp backend/.env.example backend/.env
npm run dev                     # backend on :3000 + frontend on :5173 (proxies /api to :3000)
# and the ML service on :8000 (see «ML model and service» above)
```

Open http://localhost:5173, click on the map, fill in the form. Health check: http://localhost:3000/api/v1/health

Other root scripts:

| Script              | What it does                                         |
| ------------------- | ---------------------------------------------------- |
| `npm run build`     | builds backend (`backend/dist`) and frontend (`frontend/dist`) |
| `npm run typecheck` | `tsc --noEmit` in backend and frontend               |
| `npm test`          | backend tests (if a `test` script exists)            |

Each subproject keeps its own `package-lock.json`; you can still `cd backend && npm run dev` etc.

## Docker Compose

```bash
docker compose up --build
```

- Frontend (nginx, static build + `/api` proxy to the backend): http://localhost:8080
- Backend: http://localhost:3000/api/v1/health
- ML service: http://localhost:8000/health

Compose starts the ML service (`ml/Dockerfile`, build context `ml/`) and points the backend at it (`http://ml:8000`).
Override any variable from the table below via the shell or a root `.env` file. Host ports: `FRONTEND_PORT` (default 8080),
`BACKEND_PORT` (default 3000), `ML_PORT` (default 8000).

Both images use the **repo root** as build context (they need `shared/` and `data/reference/`):
`docker build -f backend/Dockerfile .`, `docker build -f frontend/Dockerfile .`

## Environment variables (backend)

See [`backend/.env.example`](backend/.env.example).

| Variable              | Default                                  | Description                                              |
| --------------------- | ---------------------------------------- | -------------------------------------------------------- |
| `PORT`                | `3000`                                   | HTTP port                                                |
| `ML_SERVICE_URL`      | `http://localhost:8000`                  | ML service (compose: `http://ml:8000`)                   |
| `ML_TIMEOUT_MS`       | `5000`                                   | Timeout for ML requests                                  |
| `REFERENCE_DATA_DIR`  | `../data/reference`                      | Dir with `metro_stations.json`, `districts.geojson` (relative to cwd; Docker: `/app/data/reference`) |
| `GEOCODER_ENABLED`    | `true`                                   | Reverse geocoding via Nominatim                          |
| `NOMINATIM_URL`       | `https://nominatim.openstreetmap.org`    | Nominatim base URL (policy: max 1 req/s)                 |
| `GEOCODER_USER_AGENT` | `HonestPrice/0.1 (university project)`   | User-Agent sent to Nominatim                             |
| `FALLBACK_USD_UZS`    | `12100`                                  | USD→UZS rate used when cbu.uz is unreachable             |
| `CORS_ORIGIN`         | `http://localhost:5173`                  | Allowed origins, comma-separated (compose: `http://localhost:8080`) |

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on push / PR to `main`: backend typecheck, tests, build; frontend
typecheck and Vite build; ML service tests (pytest).

Map and geo data © OpenStreetMap contributors (ODbL).
