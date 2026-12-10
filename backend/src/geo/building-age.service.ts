import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BUILDINGS_TILE_ZOOM,
  type BuildingFootprint,
  type BuildingsTileResponse,
} from '../../../shared/contract';

export interface BuildingAgeResult {
  year: number | null;
  floors: number | null;
}

/** lon/lat bounding box. */
export interface BBox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

const DEFAULT_WFS_URL = 'https://maps.tashkent.uz/agemaps/geoserver/age_tashkent/ows';
const LAYER = 'age_tashkent:ho_tashkent_wgs';
const TIMEOUT_MS = 4000;
const MAX_CONCURRENT = 4; // be polite to a government server
const POINT_CACHE_LIMIT = 5000;
const TILE_CACHE_LIMIT = 2000;
const CACHE_TTL_MS = 24 * 3600_000;
const TILE_MAX_FEATURES = 3000;
const MIN_YEAR = 1800;
/** Area served by the Age Tashkent map (a bit wider than the city). Tiles outside it are rejected. */
export const TASHKENT_AREA: BBox = { minLon: 69.05, minLat: 41.15, maxLon: 69.5, maxLat: 41.45 };

const EMPTY: BuildingAgeResult = { year: null, floors: null };

/** Construction year if it is a plausible integer 1800..current year, else null ("if not sure, don't fill"). */
export function validYear(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n)) return null;
  return n >= MIN_YEAR && n <= new Date().getFullYear() ? n : null;
}

/** Number of floors if it is a positive integer, else null (0 means unknown). */
export function validFloors(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Slippy-map tile → lon/lat bounding box. */
export function tileBBox(x: number, y: number, z: number): BBox {
  const n = 2 ** z;
  const lon = (tx: number) => (tx / n) * 360 - 180;
  const lat = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  return { minLon: lon(x), maxLon: lon(x + 1), maxLat: lat(y), minLat: lat(y + 1) };
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Outer ring of the first polygon of a (Multi)Polygon geometry, as [lon, lat] (z dropped). */
function outerRing(geom: any): [number, number][] | null {
  let ring: unknown;
  if (geom?.type === 'MultiPolygon') ring = geom.coordinates?.[0]?.[0];
  else if (geom?.type === 'Polygon') ring = geom.coordinates?.[0];
  if (!Array.isArray(ring)) return null;
  const pts: [number, number][] = [];
  for (const p of ring) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    pts.push([p[0], p[1]]);
  }
  return pts.length >= 3 ? pts : null;
}

/** Area centroid of a ring of [lon, lat]; vertex average when the ring is degenerate. */
export function ringCentroid(ring: [number, number][]): [number, number] {
  // shift to the first vertex for numeric stability
  const [ox, oy] = ring[0];
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0] - ox;
    const yi = ring[i][1] - oy;
    const xj = ring[j][0] - ox;
    const yj = ring[j][1] - oy;
    const f = xj * yi - xi * yj;
    a += f;
    cx += (xj + xi) * f;
    cy += (yj + yi) * f;
  }
  if (Math.abs(a) < 1e-18) {
    // closed rings repeat the first vertex; skip it in the average
    const pts = ring.length > 3 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  }
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

/** WFS feature → footprint ([lat, lon] order), or null when it has no valid year / geometry. */
export function toFootprint(f: any): BuildingFootprint | null {
  const year = validYear(f?.properties?.data_uz);
  if (year == null) return null;
  const ring = outerRing(f.geometry);
  if (!ring) return null;
  const [clon, clat] = ringCentroid(ring);
  return {
    year,
    floors: validFloors(f.properties.floors),
    center: [round6(clat), round6(clon)],
    outline: ring.map(([lon, lat]) => [round6(lat), round6(lon)]),
  };
}

function setBounded<K, V>(cache: Map<K, V>, limit: number, key: K, value: V) {
  cache.delete(key);
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
}

/** LRU-ish read: a hit moves the entry to the end; expired entries are dropped. */
function getFresh<V>(cache: Map<string, { v: V; at: number }>, key: string): V | undefined {
  const e = cache.get(key);
  if (!e) return undefined;
  cache.delete(key);
  if (Date.now() - e.at > CACHE_TTL_MS) return undefined;
  cache.set(key, e);
  return e.v;
}

/**
 * Building construction year and floors from the Age Tashkent map of the Tashkent khokimiyat
 * (public GeoServer WFS, layer ho_tashkent_wgs: data_uz = year, floors).
 * Never throws on upstream problems: returns nulls / an empty list, and failures are not cached.
 * At most MAX_CONCURRENT upstream requests at a time; results are cached for 24 h.
 */
@Injectable()
export class BuildingAgeService {
  private readonly log = new Logger(BuildingAgeService.name);
  private readonly pointCache = new Map<string, { v: BuildingAgeResult; at: number }>();
  private readonly tileCache = new Map<string, { v: BuildingFootprint[]; at: number }>();
  private readonly tileInflight = new Map<string, Promise<BuildingFootprint[] | null>>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly config: ConfigService) {}

  private get enabled() {
    return this.config.get('BUILDING_AGE_ENABLED', 'true') === 'true';
  }

  private get baseUrl(): string {
    return this.config.get('AGE_TASHKENT_WFS_URL', DEFAULT_WFS_URL);
  }

  /** Year and floors of the building containing the point; nulls when unknown or on failure. */
  async atPoint(lat: number, lon: number): Promise<BuildingAgeResult> {
    if (!this.enabled) return EMPTY;
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    const cached = getFresh(this.pointCache, key);
    if (cached) return cached;

    const result = await this.limited(() =>
      this.fetchFeatures({
        propertyName: 'data_uz,floors',
        maxFeatures: '1',
        CQL_FILTER: `INTERSECTS(geom,POINT(${lon} ${lat}))`,
      }),
    )
      .then((features) => {
        const p = features[0]?.properties ?? {};
        return { year: validYear(p.data_uz), floors: validFloors(p.floors) };
      })
      .catch((e) => {
        this.log.warn(`Age Tashkent point query failed: ${e}`);
        return null;
      });
    if (!result) return EMPTY;
    setBounded(this.pointCache, POINT_CACHE_LIMIT, key, { v: result, at: Date.now() });
    return result;
  }

  /**
   * Buildings with a valid year whose label point (centroid) lies inside tile (x, y) at BUILDINGS_TILE_ZOOM,
   * so a building crossing a tile edge is returned by exactly one tile.
   * 400 for tiles outside the Tashkent area; empty list (not cached) when the upstream fails.
   */
  async tile(x: number, y: number): Promise<BuildingsTileResponse> {
    const z = BUILDINGS_TILE_ZOOM;
    const n = 2 ** z;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= n || y >= n) {
      throw new BadRequestException('Некорректный номер тайла');
    }
    const bbox = tileBBox(x, y, z);
    const a = TASHKENT_AREA;
    if (bbox.maxLon < a.minLon || bbox.minLon > a.maxLon || bbox.maxLat < a.minLat || bbox.minLat > a.maxLat) {
      throw new BadRequestException('Тайл находится за пределами Ташкента');
    }
    if (!this.enabled) return { z, x, y, buildings: [] };

    const key = `${x}/${y}`;
    let buildings = getFresh(this.tileCache, key);
    if (!buildings) {
      let inflight = this.tileInflight.get(key);
      if (!inflight) {
        inflight = this.fetchTile(bbox).finally(() => this.tileInflight.delete(key));
        this.tileInflight.set(key, inflight);
      }
      const fetched = await inflight;
      buildings = fetched ?? [];
      if (fetched) setBounded(this.tileCache, TILE_CACHE_LIMIT, key, { v: fetched, at: Date.now() });
    }
    return { z, x, y, buildings };
  }

  /** null on failure (so it is not cached). */
  private async fetchTile(b: BBox): Promise<BuildingFootprint[] | null> {
    try {
      const features = await this.limited(() =>
        this.fetchFeatures({
          propertyName: 'data_uz,floors,geom',
          maxFeatures: String(TILE_MAX_FEATURES),
          bbox: `${b.minLon},${b.minLat},${b.maxLon},${b.maxLat},EPSG:4326`,
        }),
      );
      const out: BuildingFootprint[] = [];
      for (const f of features) {
        const fp = toFootprint(f);
        if (!fp) continue;
        const [clat, clon] = fp.center;
        if (clon >= b.minLon && clon < b.maxLon && clat > b.minLat && clat <= b.maxLat) out.push(fp);
      }
      return out;
    } catch (e) {
      this.log.warn(`Age Tashkent tile query failed: ${e}`);
      return null;
    }
  }

  private async fetchFeatures(params: Record<string, string>): Promise<any[]> {
    const qs = new URLSearchParams({
      service: 'WFS',
      version: '1.0.0',
      request: 'GetFeature',
      typeName: LAYER,
      outputFormat: 'application/json',
      ...params,
    });
    const res = await fetch(`${this.baseUrl}?${qs}`, {
      headers: { 'User-Agent': this.config.get('GEOCODER_USER_AGENT', 'HonestPrice/0.1') },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j: any = await res.json();
    if (!Array.isArray(j?.features)) throw new Error('unexpected response');
    return j.features;
  }

  /** Runs fn with at most MAX_CONCURRENT upstream requests in flight. */
  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= MAX_CONCURRENT) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // hand the slot over
      else this.active--;
    }
  }
}
