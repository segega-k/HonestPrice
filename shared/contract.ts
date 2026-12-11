/**
 * HonestPrice API contract (DRAFT — pending team approval). Version: CONTRACT_VERSION below.
 *
 * Single source of truth for the frontend <-> backend API.
 * Backend <-> ML service contract: ModelFeatures / Prediction at the bottom of this file.
 * The model is the ML team's (ml/models/model_sale.joblib, unchanged); ml/service wraps it in HTTP.
 * Human-readable description: docs/CONTRACT.md
 *
 * Only types and plain constant arrays here: this file is imported by both the
 * React app (Vite) and the NestJS backend, so it must not import anything.
 */

export const CONTRACT_VERSION = '0.12.0';

/**
 * Price models the user can choose (ml/service):
 * - v1: the ML team's LightGBM (ml/models, unchanged) — starts from the average over all listings;
 * - v2: the district's typical price for this property type, corrected by LightGBM (ml/v2).
 */
export const MODEL_IDS = ['v1', 'v2'] as const;
export type ModelId = (typeof MODEL_IDS)[number];
export const DEFAULT_MODEL: ModelId = 'v1';

/** Market: SALE of residential property in Tashkent. All prices are total sale prices in USD. */

// ───────────────────────── Enumerations ─────────────────────────

/** Квартира / частный дом — required, changes which fields apply. */
export const PROPERTY_TYPES = ['apartment', 'house'] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

/**
 * Apartment layout as used on the Tashkent market.
 * Classic values match OLX.uz "Планировка"; euro_* are extracted from listing text
 * (кухня-гостиная + N-1 спален; euro_2 = «евродвушка»).
 */
export const LAYOUTS = [
  'studio', // Студия
  'euro_2', // Евродвушка
  'euro_3', // Евротрёшка
  'euro_4', // Евро-четырёхкомнатная
  'separate', // Раздельная (классическая)
  'adjacent', // Смежная
  'adjacent_separate', // Смежно-раздельная
  'multilevel', // Многоуровневая / дуплекс
  'malosemeyka', // Малосемейка
] as const;
export type Layout = (typeof LAYOUTS)[number];

/** Layouts that fix the number of rooms (backend rejects a mismatch, UI sets rooms automatically). */
export const LAYOUT_ROOMS: Partial<Record<Layout, number>> = { studio: 1, euro_2: 2, euro_3: 3, euro_4: 4 };

export const BUILDING_TYPES = ['panel', 'brick', 'monolith', 'block', 'other'] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];

export const RENOVATIONS = ['needs_repair', 'cosmetic', 'euro', 'designer'] as const;
export type Renovation = (typeof RENOVATIONS)[number];

export const FURNISHINGS = ['none', 'partial', 'full'] as const;
export type Furnishing = (typeof FURNISHINGS)[number];

export const BATHROOM_TYPES = ['separate', 'combined'] as const;
export type BathroomType = (typeof BATHROOM_TYPES)[number];

export const BALCONY_TYPES = ['none', 'balcony', 'loggia'] as const;
export type BalconyType = (typeof BALCONY_TYPES)[number];

export const CURRENCIES = ['USD', 'UZS'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const DISTRICT_CODES = [
  'almazar',
  'bektemir',
  'chilanzar',
  'mirabad',
  'mirzo_ulugbek',
  'sergeli',
  'shaykhantahur',
  'uchtepa',
  'yakkasaray',
  'yangi_tashkent',
  'yangihayot',
  'yashnabad',
  'yunusabad',
] as const;
export type DistrictCode = (typeof DISTRICT_CODES)[number];

export type Verdict = 'below_market' | 'fair' | 'above_market';

// ───────────────────────── Shared objects ─────────────────────────

export interface LatLon {
  lat: number; // WGS84, Tashkent bbox 41.15..41.45
  lon: number; // WGS84, Tashkent bbox 69.05..69.50
}

/** Everything the backend can find out about a point. Values are null when unknown. */
export interface LocationInfo {
  lat: number;
  lon: number;
  address: string | null; // human-readable address (reverse geocoding)
  district: { code: DistrictCode; name: string } | null; // null = outside Tashkent city
  nearest_metro: NearbyPlace | null;
  nearest_school: NearbyPlace | null; // data/reference/schools.json (OSM amenity=school)
  nearest_mall: NearbyPlace | null; // data/reference/malls.json (OSM; see scripts/build_reference_data.py)
  nearest_market: NearbyPlace | null; // data/reference/markets.json (bazaars, OSM amenity=marketplace)
  nearest_hospital: NearbyPlace | null; // data/reference/hospitals.json (hospitals and state polyclinics, OSM)
  /** Closest trunk/primary/secondary road (data/reference/roads.geojson), straight-line distance. */
  nearest_major_road: { name: string | null; road_class: RoadClass; distance_m: number } | null;
  distance_to_center_km: number; // to Amir Temur square
  /**
   * Data about the building under the point, used to prefill the form (the user can edit it).
   * Values are null when the point is not inside a known building or the source has no reliable value.
   */
  building: {
    year_built: number | null; // 1800..current year
    floors_total: number | null;
    year_source: BuildingDataSource | null; // where year_built came from
  };
}

// ───────────────────────── GET /api/v1/geo/lookup?lat=&lon= ─────────────────────────

export type GeoLookupResponse = LocationInfo;

/** age_tashkent = Age Tashkent building age map (Tashkent khokimiyat, age.tashkent.uz); osm = OpenStreetMap tags. */
export type BuildingDataSource = 'age_tashkent' | 'osm';

// ───────────────────────── GET /api/v1/geo/buildings?x=&y= ─────────────────────────
// Buildings with a known construction year inside one slippy-map tile at BUILDINGS_TILE_ZOOM
// (x, y = tile indices). Used for year labels on the map. Buildings without a reliable year are omitted.

export const BUILDINGS_TILE_ZOOM = 17;

export interface BuildingFootprint {
  year: number; // construction year, 1800..current year
  floors: number | null;
  center: [number, number]; // [lat, lon], label position
  outline: [number, number][]; // outer ring, [lat, lon] pairs
}

export interface BuildingsTileResponse {
  z: number;
  x: number;
  y: number;
  buildings: BuildingFootprint[];
}

// ───────────────────────── GET /api/v1/geo/search?q= ─────────────────────────
// Address search (forward geocoding) limited to Tashkent. q: 3..200 chars. Max 5 results.

export interface GeoSearchResult {
  label: string; // human-readable address
  lat: number;
  lon: number;
}
export type GeoSearchResponse = GeoSearchResult[];

/** A place near the selected point; distance is straight-line (haversine), meters. */
export interface NearbyPlace {
  name: string;
  distance_m: number;
  lat: number;
  lon: number;
}

/** A point for a map layer. */
export interface MapPoint {
  name: string; // Russian name when available
  lat: number;
  lon: number;
}

// ───────────────────────── GET /api/v1/geo/metro ─────────────────────────
// All metro stations, for the map layer.

export type MetroStation = MapPoint;
export type MetroStationsResponse = MetroStation[];

// ───────────────────────── GET /api/v1/geo/pois?kind= ─────────────────────────
// All schools, shopping malls or bazaars, for the optional map layers.

export const POI_KINDS = ['school', 'mall', 'market', 'hospital'] as const;
export type PoiKind = (typeof POI_KINDS)[number];
export type PoisResponse = MapPoint[];

// ───────────────────────── GET /api/v1/geo/roads ─────────────────────────
// Major roads of Tashkent for the «Дороги» map mode (served gzip-compressed, ~1.5 MB raw).
// Road class from OpenStreetMap; this is the road network, NOT measured traffic.

export const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary'] as const;
export type RoadClass = (typeof ROAD_CLASSES)[number];

export interface RoadsResponse {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: { road_class: RoadClass; name: string | null };
    geometry: { type: 'LineString'; coordinates: [number, number][] }; // [lon, lat]
  }[];
}

// ───────────────────────── GET /api/v1/geo/districts ─────────────────────────
// District boundaries as a GeoJSON FeatureCollection (MultiPolygon geometries,
// properties: { code: DistrictCode, name: string }), for highlighting on the map.

export interface DistrictsResponse {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: { code: DistrictCode; name: string };
    geometry: { type: 'MultiPolygon'; coordinates: number[][][][] };
  }[];
}

// ───────────────────────── GET /api/v1/options ─────────────────────────

export interface Option<T extends string = string> {
  value: T;
  label: string; // Russian label for UI
}

export interface OptionsResponse {
  contract_version: string;
  property_types: Option<PropertyType>[];
  layouts: Option<Layout>[];
  layout_rooms: Partial<Record<Layout, number>>;
  building_types: Option<BuildingType>[];
  renovations: Option<Renovation>[];
  furnishings: Option<Furnishing>[];
  bathroom_types: Option<BathroomType>[];
  balcony_types: Option<BalconyType>[];
  currencies: Option<Currency>[];
  districts: Option<DistrictCode>[];
}

// ───────────────────────── POST /api/v1/estimate ─────────────────────────

/** What the user fills in. Required fields are marked; everything else is optional (null = "не знаю"). */
export interface EstimateRequest {
  location: LatLon; // required — point on the map
  property_type: PropertyType; // required — квартира / дом
  rooms: number; // required, 1..10
  total_area: number; // required, m², 10..500 for apartments, 10..2000 for houses; at least 8 m² per room
  floor?: number | null; // required for apartment (1..60, <= floors_total); ignored for house
  floors_total: number; // required, 1..60 — этажей в доме
  layout?: Layout | null; // apartments only; studio/euro_N must match rooms (LAYOUT_ROOMS)
  land_area?: number | null; // houses only — площадь участка в сотках (1 сотка = 100 м²), 0.5..100

  living_area?: number | null; // m², 5..1500; living + kitchen <= total_area
  kitchen_area?: number | null; // m², 2..100
  building_type?: BuildingType | null;
  year_built?: number | null; // 1900..2030; backend may fill it from OSM
  is_new_building?: boolean | null;
  renovation?: Renovation | null;
  furnishing?: Furnishing | null;
  bathroom_type?: BathroomType | null;
  bathrooms_count?: number | null; // 1..5
  balcony?: BalconyType | null; // apartments only
  has_parking?: boolean | null;
  has_elevator?: boolean | null; // apartments only
  is_first_line?: boolean | null; // houses only — «первая линия»: the house faces a main road

  /**
   * Optional free text about the property, up to DESCRIPTION_MAX_LENGTH characters. The model was trained on
   * listing texts: words like «евроремонт», «новостройка», «парковка» in it change the estimate.
   */
  description?: string | null;

  /** Optional: the price the user was offered, to check it against the market. */
  offered_price?: { amount: number; currency: Currency } | null;

  /** Which price model to use; DEFAULT_MODEL when omitted. */
  model?: ModelId | null;
}

export const DESCRIPTION_MAX_LENGTH = 2000;

/**
 * Explanation factors shown to the user. Factors about things the form does not ask (urgent sale, the text
 * itself, first line for an apartment, new building for a house) are summed into one 'other' factor.
 */
export type ShownFactor = FactorKey | 'other';

export interface Factor {
  feature: ShownFactor; // machine name, e.g. "area", "location"; 'other' = «Прочие факторы», always last
  label: string; // Russian label, e.g. "Общая площадь"
  value: string; // formatted value, e.g. "65 м²", "Юнусабадский район"
  impact_usd: number; // signed contribution to the sale price, USD
}

export interface EstimateResponse {
  contract_version: string;
  model_id: ModelId;
  model_version: string;
  currency_rate: { usd_uzs: number; date: string; source: 'cbu' | 'fallback' };

  estimate: {
    price_usd: number; // recommended market sale price, USD (total)
    price_uzs: number;
    price_per_m2_usd: number; // price_usd / total_area
    low_usd: number; // lower bound of the market range
    high_usd: number; // upper bound of the market range
  };

  /** Present only if offered_price was sent. */
  offer_check: {
    offered_usd: number;
    diff_usd: number; // offered - estimate
    diff_percent: number; // (offered - estimate) / estimate * 100
    verdict: Verdict; // below low_usd → below_market, above high_usd → above_market, else fair
  } | null;

  /** base_usd + sum(factors.impact_usd) == estimate.price_usd (± rounding). */
  explanation: {
    base_usd: number; // the starting price: see base_scope
    /** market = average over all listings (v1); district = typical price of such a property in its district (v2). */
    base_scope: 'market' | 'district';
    factors: Factor[]; // sorted by |impact_usd| desc
  };

  location: LocationInfo;
  /** Which fields the backend filled in or corrected itself (for transparency in UI). */
  derived_fields: ('year_built' | 'is_new_building')[];
}

// ───────────────────────── Errors ─────────────────────────

export interface ApiError {
  statusCode: number;
  error: string;
  message: string | string[];
}

// ───────────────────────── Backend → ML service ─────────────────────────
// POST {ML_SERVICE_URL}/predict?model=v1|v2   body: ModelFeatures   response: Prediction
// GET  {ML_SERVICE_URL}/models    response: [{ id, version, median_error_pct: { apartment, house } }]
// GET  {ML_SERVICE_URL}/health    response: { status: 'ok', model_version: string, model_sha256: string }
// GET  {ML_SERVICE_URL}/model     response: the ML team's metrics.json (model comparison, accuracy)
// Service: ml/service (FastAPI) around the ML team's model. Description: docs/CONTRACT.md §4.

/**
 * One listing in the columns the model was trained on (ml/data/all_listings.csv, read by train.build_features).
 * Everything the form has beyond these columns (renovation, furniture, year, wall material, elevator, kitchen,
 * bathrooms, balcony, layout, parking, distances to metro / school / mall / market / hospital / road ...)
 * is written by the backend into `description` as text, the way sellers write listings.
 */
export interface ModelFeatures {
  property_type: PropertyType; // the model also knows 'land'; the site does not offer it
  area_m2: number;
  land_area_sotka: number | null; // houses only
  rooms: number;
  floor: number | null; // null for houses
  total_floors: number;
  latitude: number;
  longitude: number;
  city: 'Toshkent'; // the model was trained on all of Uzbekistan; the site covers Tashkent city
  district_norm: string | null; // Russian district name, as in the dataset: «Юнусабадский район»
  title: string; // always '' (listing titles are not used)
  description: string; // the user's text + the facts from the form and the map
}

/** Groups of model features in the explanation (ml/service/model.py FEATURE_FACTORS). */
export const FACTOR_KEYS = [
  'area', // area_m2, area_per_room
  'land_area', // land_area_sotka (houses)
  'rooms',
  'floor', // floor, total_floors, floor ratio, first / last floor
  'location', // coordinates, distance to the center
  'district', // district, city
  'property_type',
  'renovation', // words in the description: ремонт / без ремонта
  'furnishing',
  'new_building',
  'parking',
  'metro',
  'urgent',
  'first_line',
  'listing', // length of the description, number of photos (typical value)
] as const;
export type FactorKey = (typeof FACTOR_KEYS)[number];

export interface Prediction {
  price_usd: number; // point estimate of the sale price, USD
  low_usd: number; // lower bound of the 80% interval
  high_usd: number; // upper bound of the 80% interval
  base_usd: number; // model's average (SHAP bias); base_usd + sum(contributions) == price_usd
  contributions: { feature: FactorKey; impact_usd: number }[];
  model_version: string; // e.g. "LightGBM sale · 246d7da5" (start of the model file's SHA-256)
  model_id: ModelId;
  base_scope: 'market' | 'district';
}
