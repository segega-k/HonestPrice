# HonestPrice

AI-based residential property price estimator for Tashkent (sale / purchase of apartments and houses).

```
frontend/        React + Vite + Leaflet — map on the left, property form on the right, result + explanation
backend/         NestJS — validation, geo enrichment (district, metro, address), currency, calls the ML service
shared/          contract.ts — API types for frontend/backend AND the backend→ML contract (ModelFeatures / Prediction)
data/reference/  metro stations + district polygons (OpenStreetMap)
scripts/         build_reference_data.py — regenerates data/reference
docs/CONTRACT.md — the API / data contract (read this first)
```

## Contract

The single source of truth is [`shared/contract.ts`](shared/contract.ts) (imported by the backend directly and by the
frontend via the `@contract` alias). The human-readable description is [`docs/CONTRACT.md`](docs/CONTRACT.md).
Any contract change: edit both in one PR and bump `CONTRACT_VERSION`.

## ML service (external)

The ML service is developed and run separately by the ML team — it is **not** part of this repo.
It must implement `POST /predict` (ModelFeatures → Prediction) and `GET /health` (see docs/CONTRACT.md §4).
The backend reaches it via `ML_SERVICE_URL`. Without it, `/api/v1/estimate` returns 503; everything else
(map, address, district, metro) works.

## Quick start (local)

Requirements: Node 22 (20+ works).

```bash
npm install                     # root: installs `concurrently`
npm run install:all             # npm ci in backend/ and frontend/
cp backend/.env.example backend/.env   # set ML_SERVICE_URL to the ML team's service
npm run dev                     # backend on :3000 + frontend on :5173 (proxies /api to :3000)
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

By default the backend expects the ML service on the host at port 8000 (`http://host.docker.internal:8000`).
Override any variable from the table below via the shell or a root `.env` file, e.g.
`ML_SERVICE_URL=http://ml.example:8000 docker compose up --build`. Host ports: `FRONTEND_PORT` (default 8080),
`BACKEND_PORT` (default 3000).

Both images use the **repo root** as build context (they need `shared/` and `data/reference/`):
`docker build -f backend/Dockerfile .`, `docker build -f frontend/Dockerfile .`

## Environment variables (backend)

See [`backend/.env.example`](backend/.env.example).

| Variable              | Default                                  | Description                                              |
| --------------------- | ---------------------------------------- | -------------------------------------------------------- |
| `PORT`                | `3000`                                   | HTTP port                                                |
| `ML_SERVICE_URL`      | `http://localhost:8000`                  | ML team's service (compose: `http://host.docker.internal:8000`) |
| `ML_TIMEOUT_MS`       | `5000`                                   | Timeout for ML requests                                  |
| `REFERENCE_DATA_DIR`  | `../data/reference`                      | Dir with `metro_stations.json`, `districts.geojson` (relative to cwd; Docker: `/app/data/reference`) |
| `GEOCODER_ENABLED`    | `true`                                   | Reverse geocoding via Nominatim                          |
| `NOMINATIM_URL`       | `https://nominatim.openstreetmap.org`    | Nominatim base URL (policy: max 1 req/s)                 |
| `GEOCODER_USER_AGENT` | `HonestPrice/0.1 (university project)`   | User-Agent sent to Nominatim                             |
| `FALLBACK_USD_UZS`    | `12100`                                  | USD→UZS rate used when cbu.uz is unreachable             |
| `CORS_ORIGIN`         | `http://localhost:5173`                  | Allowed origins, comma-separated (compose: `http://localhost:8080`) |

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on push / PR to `main`: backend typecheck, tests, build; frontend
typecheck and Vite build.

Map and geo data © OpenStreetMap contributors (ODbL).
