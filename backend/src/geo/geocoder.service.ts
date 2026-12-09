import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { GeoSearchResult } from '../../../shared/contract';

export interface ReverseGeocodeResult {
  address: string | null;
  year_built: number | null;
  floors_total: number | null;
}

const EMPTY: ReverseGeocodeResult = { address: null, year_built: null, floors_total: null };
const CACHE_LIMIT = 5000; // ~1 MB; oldest entries are evicted first
const SEARCH_CACHE_LIMIT = 2000;
/** Tashkent bounding box for forward search: left,top,right,bottom. */
const TASHKENT_VIEWBOX = '69.05,41.45,69.50,41.15';
const SEARCH_LIMIT = 5;

/** Short human-readable address from a Nominatim result with addressdetails=1. */
function formatAddress(j: any): string | null {
  const a = j.address ?? {};
  const street = [a.road, a.house_number].filter(Boolean).join(', ');
  const area = a.neighbourhood ?? a.quarter ?? a.suburb;
  return [street, area].filter(Boolean).join(', ') || j.display_name || null;
}

function setBounded<K, V>(cache: Map<K, V>, limit: number, key: K, value: V) {
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
}

/**
 * Geocoding via OpenStreetMap Nominatim:
 * - reverse: address + building tags (start_date, building:levels) when the building is mapped;
 * - search: forward geocoding of an address typed by the user, limited to Tashkent.
 *
 * Nominatim usage policy: max 1 request/second and a descriptive User-Agent.
 * Results are cached; requests of both kinds share one serialized queue.
 * Never throws — returns nulls / [] on failure.
 * Can be swapped for Yandex/Google geocoder later without changing the contract.
 */
@Injectable()
export class GeocoderService {
  private readonly log = new Logger(GeocoderService.name);
  private readonly cache = new Map<string, ReverseGeocodeResult>();
  private readonly searchCache = new Map<string, GeoSearchResult[]>();
  private queue: Promise<unknown> = Promise.resolve();
  private lastCall = 0;

  constructor(private readonly config: ConfigService) {}

  private get enabled() {
    return this.config.get('GEOCODER_ENABLED', 'true') === 'true';
  }

  async reverse(lat: number, lon: number): Promise<ReverseGeocodeResult> {
    if (!this.enabled) return EMPTY;
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const result = await this.throttled(() => this.fetchReverse(lat, lon)).catch((e) => {
      this.log.warn(`Reverse geocoding failed: ${e}`);
      return EMPTY;
    });
    if (result !== EMPTY) setBounded(this.cache, CACHE_LIMIT, key, result);
    return result;
  }

  /** Forward geocoding inside the Tashkent bounding box. Results are NOT yet filtered by district. */
  async search(q: string): Promise<GeoSearchResult[]> {
    if (!this.enabled) return [];
    const key = q.trim().toLowerCase().replace(/\s+/g, ' ');
    const cached = this.searchCache.get(key);
    if (cached) return cached;

    const result = await this.throttled(() => this.fetchSearch(key)).catch((e) => {
      this.log.warn(`Address search failed: ${e}`);
      return null;
    });
    if (!result) return [];
    setBounded(this.searchCache, SEARCH_CACHE_LIMIT, key, result);
    return result;
  }

  /** Runs fn in the shared queue, at most one Nominatim request per ~1.1 s. */
  private throttled<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      const wait = 1100 - (Date.now() - this.lastCall);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastCall = Date.now();
      return fn();
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async fetchJson(path: string): Promise<any> {
    const base = this.config.get('NOMINATIM_URL', 'https://nominatim.openstreetmap.org');
    const res = await fetch(`${base}${path}`, {
      headers: { 'User-Agent': this.config.get('GEOCODER_USER_AGENT', 'HonestPrice/0.1') },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  private async fetchReverse(lat: number, lon: number): Promise<ReverseGeocodeResult> {
    const j = await this.fetchJson(
      `/reverse?format=jsonv2&zoom=18&addressdetails=1&extratags=1&accept-language=ru&lat=${lat}&lon=${lon}`,
    );
    const tags = j.extratags ?? {};
    const yearMatch = String(tags.start_date ?? tags['building:start_date'] ?? '').match(/\b(1[89]\d\d|20\d\d)\b/);
    const levels = parseInt(tags['building:levels'] ?? '', 10);
    return {
      address: formatAddress(j),
      year_built: yearMatch ? Number(yearMatch[1]) : null,
      floors_total: Number.isFinite(levels) && levels > 0 ? levels : null,
    };
  }

  private async fetchSearch(q: string): Promise<GeoSearchResult[]> {
    const j = await this.fetchJson(
      `/search?format=jsonv2&addressdetails=1&accept-language=ru&countrycodes=uz&limit=${SEARCH_LIMIT}` +
        `&viewbox=${TASHKENT_VIEWBOX}&bounded=1&q=${encodeURIComponent(q)}`,
    );
    if (!Array.isArray(j)) throw new Error('unexpected response');
    const out: GeoSearchResult[] = [];
    for (const r of j) {
      const lat = Number(r.lat);
      const lon = Number(r.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const address = formatAddress(r);
      // POIs (malls, schools...) have a name that is not part of the street address
      const name = typeof r.name === 'string' && r.name && !address?.includes(r.name) ? r.name : null;
      const label = [name, address].filter(Boolean).join(', ');
      if (label) out.push({ label, lat, lon });
    }
    return out;
  }
}
