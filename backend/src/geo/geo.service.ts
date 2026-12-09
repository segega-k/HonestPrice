import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  DistrictCode,
  DistrictsResponse,
  LocationInfo,
  MetroStationsResponse,
} from '../../../shared/contract';
import { LABELS } from '../options/labels';

/** Entry of data/reference/metro_stations.json. */
interface MetroStationRef {
  name_ru: string;
  lat: number;
  lon: number;
}
interface DistrictShape {
  code: DistrictCode;
  polygons: [number, number][][][]; // MultiPolygon: polygon -> rings -> [lon, lat]
  bbox: [number, number, number, number]; // minLon, minLat, maxLon, maxLat
}

/** Amir Temur square — the conventional city center. */
export const CITY_CENTER = { lat: 41.31108, lon: 69.27966 };

/** Great-circle distance in meters. The ML team must compute training features with the same formula (docs/CONTRACT.md §4). */
export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function pointInRing(lon: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Offline geo features computed from data/reference (no network). */
@Injectable()
export class GeoService implements OnModuleInit {
  private readonly log = new Logger(GeoService.name);
  private metro: MetroStationRef[] = [];
  private districts: DistrictShape[] = [];
  private metroResponse: MetroStationsResponse = [];
  private districtsResponse: DistrictsResponse = { type: 'FeatureCollection', features: [] };

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const dir = resolve(process.cwd(), this.config.get('REFERENCE_DATA_DIR', '../data/reference'));
    this.metro = JSON.parse(readFileSync(resolve(dir, 'metro_stations.json'), 'utf-8'));
    const fc = JSON.parse(readFileSync(resolve(dir, 'districts.geojson'), 'utf-8'));
    this.districts = fc.features.map((f: any) => {
      const polygons = f.geometry.coordinates as [number, number][][][];
      const pts = polygons.flat(2);
      return {
        code: f.properties.code,
        polygons,
        bbox: [
          Math.min(...pts.map((p) => p[0])),
          Math.min(...pts.map((p) => p[1])),
          Math.max(...pts.map((p) => p[0])),
          Math.max(...pts.map((p) => p[1])),
        ],
      };
    });
    // responses for the map layers are built once and served as is
    this.metroResponse = this.metro.map((s) => ({ name: s.name_ru, lat: s.lat, lon: s.lon }));
    this.districtsResponse = {
      type: 'FeatureCollection',
      features: this.districts.map((d) => ({
        type: 'Feature',
        properties: { code: d.code, name: LABELS.districts[d.code] },
        geometry: { type: 'MultiPolygon', coordinates: d.polygons },
      })),
    };
    this.log.log(`Loaded ${this.metro.length} metro stations, ${this.districts.length} districts from ${dir}`);
  }

  district(lat: number, lon: number): { code: DistrictCode; name: string } | null {
    for (const d of this.districts) {
      const [x0, y0, x1, y1] = d.bbox;
      if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
      // GeoJSON polygon: ring 0 is the outer boundary, the rest are holes
      const inPolygon = (poly: [number, number][][]) =>
        pointInRing(lon, lat, poly[0]) && !poly.slice(1).some((hole) => pointInRing(lon, lat, hole));
      if (d.polygons.some(inPolygon)) {
        return { code: d.code, name: LABELS.districts[d.code] };
      }
    }
    return null;
  }

  nearestMetro(lat: number, lon: number): LocationInfo['nearest_metro'] {
    let best: MetroStationRef | null = null;
    let bestDist = Infinity;
    for (const s of this.metro) {
      const d = haversineM(lat, lon, s.lat, s.lon);
      if (d < bestDist) [best, bestDist] = [s, d];
    }
    return best && { name: best.name_ru, distance_m: Math.round(bestDist), lat: best.lat, lon: best.lon };
  }

  metroStations(): MetroStationsResponse {
    return this.metroResponse;
  }

  districtsGeoJson(): DistrictsResponse {
    return this.districtsResponse;
  }

  distanceToCenterKm(lat: number, lon: number): number {
    return Math.round(haversineM(lat, lon, CITY_CENTER.lat, CITY_CENTER.lon) / 10) / 100;
  }
}
