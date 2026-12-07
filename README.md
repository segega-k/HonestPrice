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

The ML service is developed by the ML team separately. It must implement
`POST /predict` (ModelFeatures → Prediction) and `GET /health` — see docs/CONTRACT.md §4.

## Run locally

Requirements: Node 20+.

```bash
# Backend (port 3000)
cd backend
npm install
cp .env.example .env     # set ML_SERVICE_URL to the ML team's service
npm run dev

# Frontend (port 5173, proxies /api to :3000)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173, click on the map, fill in the form.
Without a running ML service, `/api/v1/estimate` returns 503; everything else (map, address, district, metro) works.

Health check: http://localhost:3000/api/v1/health

Map and geo data © OpenStreetMap contributors (ODbL).
