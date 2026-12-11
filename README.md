# HonestPrice

**Fair market price of an apartment or a house in Tashkent.** Pick the place on the map, describe the property —
HonestPrice estimates its sale price with a machine-learning model trained on real listings, explains which
factors raise or lower it and tells whether a price you were offered is fair.

University AI project. Map and geo data © OpenStreetMap contributors (ODbL).

## Features

- **Estimate:** price in USD and UZS, price per m², 80% range, verdict on an offered price (below / within /
  above market) and a dollar-by-dollar explanation (SHAP) — in an animated report dialog.
- **Two models:** the **main model** (v1, «Market», default) — LightGBM; the **backup model** (v2,
  «Neighbourhood») — the main model averaged with a district model, slightly more accurate. See [`docs/ml/MODEL_VERSIONS.md`](docs/ml/MODEL_VERSIONS.md).
- **Map:** address search, location card with the nearest metro, school, mall, bazaar, hospital and major road;
  building year and floors prefilled from the city's Age Tashkent map; layers; views Standard / Roads (live Yandex
  traffic) / Building years.
- **Convenience:** estimate history in the browser, form reset, Russian / English, light / dark theme.

## Structure

```
frontend/   React + Vite + Leaflet          backend/   NestJS API (/api/v1, Swagger: /api/docs)
shared/     contract.ts — all API types      ml/        main model, its code and dataset (never edited)
ml/v2/      backup model                     ml/service FastAPI service for both models
scripts/    build_reference_data.py          data/reference  OpenStreetMap layers
docs/       CONTRACT.md (API and model contract), ml/MODEL_VERSIONS.md
```

The main model's files are pinned by SHA-256 in `ml/MODEL_SHA256SUMS`: the service won't start and the tests fail if
any of them changes. The backend writes the form answers and distances into the listing text the model reads
(`backend/src/estimate/listing-text.ts`); details in [`docs/CONTRACT.md`](docs/CONTRACT.md) §4.

## Run locally

Requirements: Node.js 22+, Python 3.12+ (also checked on Node.js 24 and Python 3.14).
macOS only: `brew install libomp` — LightGBM needs it, without it the ML service fails to start with
`Library not loaded: @rpath/libomp.dylib`.

```bash
npm install && npm run install:all                 # JS dependencies
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local        # optional: Yandex Maps key
```

Terminal 1 — ML service (keep it running):

```bash
cd ml && python3 -m venv .venv
source .venv/bin/activate                           # Windows: .venv\Scripts\activate
pip install -r service/requirements-dev.txt
uvicorn service.app:app --port 8000
```

Terminal 2 — backend :3000 + website :5173:

```bash
npm run dev
```

Open http://localhost:5173. Health: http://localhost:3000/api/v1/health — `"ml":{"status":"ok"}` means the ML
service is reachable.

Tests: `npm run typecheck`, `npm test` (backend unit + e2e), `cd ml && python -m pytest service`.

## Deploy (Docker Compose)

```bash
cp .env.example .env              # YANDEX_MAPS_API_KEY (optional), ports
docker compose up -d --build      # ml :8000 → backend :3000 → frontend :8080
```

For production: put a reverse proxy with HTTPS in front of `frontend` and expose only it, set `CORS_ORIGIN` to
your domain and `TRUST_PROXY=1`, and set `GEOCODER_USER_AGENT` with a contact (Nominatim allows 1 request/s).
All backend variables are listed with defaults in [`backend/.env.example`](backend/.env.example).
`.env` files are ignored by git and Docker — never commit keys.

## Yandex Maps API key

Needed only for the **Roads** view (live traffic on a Yandex map); without it that view shows a notice.

1. At the [Yandex Developer Dashboard](https://developer.tech.yandex.ru/services/) choose **Connect APIs →
   JavaScript API and HTTP Geocoder** (free plan; a new key can take ~15 minutes to start working).
2. In the key's settings allow only your domain(s) and `localhost` as **HTTP Referer** — the key is visible in the
   browser, the restriction keeps others from using it.
3. Development: `VITE_YANDEX_MAPS_API_KEY=<key>` in `frontend/.env.local`, restart `npm run dev`.
   Docker: `YANDEX_MAPS_API_KEY=<key>` in `.env`, then `docker compose up -d --build frontend`.

## Data sources

Listings for training: salomuy.uz (`ml/data/`). Map layers: OpenStreetMap via Overpass
(`python scripts/build_reference_data.py`). Live: addresses — Nominatim, building year — Age Tashkent,
USD/UZS rate — Central Bank of Uzbekistan, traffic — Yandex Maps.
