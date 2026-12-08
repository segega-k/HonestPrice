import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ReverseGeocodeResult {
  address: string | null;
  year_built: number | null;
  floors_total: number | null;
}

const EMPTY: ReverseGeocodeResult = { address: null, year_built: null, floors_total: null };
const CACHE_LIMIT = 5000; // ~1 MB; oldest entries are evicted first

/**
 * Reverse geocoding via OpenStreetMap Nominatim: address + building tags
 * (start_date, building:levels) when the building is mapped.
 *
 * Nominatim usage policy: max 1 request/second and a descriptive User-Agent.
 * Results are cached; requests are serialized. Never throws — returns nulls on failure.
 * Can be swapped for Yandex/Google geocoder later without changing the contract.
 */
@Injectable()
export class GeocoderService {
  private readonly log = new Logger(GeocoderService.name);
  private readonly cache = new Map<string, ReverseGeocodeResult>();
  private queue: Promise<unknown> = Promise.resolve();
  private lastCall = 0;

  constructor(private readonly config: ConfigService) {}

  async reverse(lat: number, lon: number): Promise<ReverseGeocodeResult> {
    if (this.config.get('GEOCODER_ENABLED', 'true') !== 'true') return EMPTY;
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const task = this.queue.then(() => this.fetchThrottled(lat, lon));
    this.queue = task.catch(() => undefined);
    const result = await task.catch((e) => {
      this.log.warn(`Reverse geocoding failed: ${e}`);
      return EMPTY;
    });
    if (result !== EMPTY) {
      if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, result);
    }
    return result;
  }

  private async fetchThrottled(lat: number, lon: number): Promise<ReverseGeocodeResult> {
    const wait = 1100 - (Date.now() - this.lastCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastCall = Date.now();

    const base = this.config.get('NOMINATIM_URL', 'https://nominatim.openstreetmap.org');
    const url =
      `${base}/reverse?format=jsonv2&zoom=18&addressdetails=1&extratags=1&accept-language=ru` +
      `&lat=${lat}&lon=${lon}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': this.config.get('GEOCODER_USER_AGENT', 'HonestPrice/0.1') },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j: any = await res.json();
    const a = j.address ?? {};
    const street = [a.road, a.house_number].filter(Boolean).join(', ');
    const area = a.neighbourhood ?? a.quarter ?? a.suburb;
    const address = [street, area].filter(Boolean).join(', ') || j.display_name || null;

    const tags = j.extratags ?? {};
    const yearMatch = String(tags.start_date ?? tags['building:start_date'] ?? '').match(/\b(1[89]\d\d|20\d\d)\b/);
    const levels = parseInt(tags['building:levels'] ?? '', 10);
    return {
      address,
      year_built: yearMatch ? Number(yearMatch[1]) : null,
      floors_total: Number.isFinite(levels) && levels > 0 ? levels : null,
    };
  }
}
