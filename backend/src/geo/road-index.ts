import type { LocationInfo, RoadsResponse } from '../../../shared/contract';

export type NearestRoad = NonNullable<LocationInfo['nearest_major_road']>;

const EARTH_R = 6_371_000;
const RAD = Math.PI / 180;
/** Grid cell size in degrees (~0.83 km of longitude × 1.1 km of latitude in Tashkent). */
const DEFAULT_CELL_DEG = 0.01;
/** Search no further than this many rings of cells (~40 km): beyond that there is no "nearest road". */
const MAX_RINGS = 50;

/**
 * Nearest major road to a point. Segments are pre-indexed in a regular lon/lat grid; a lookup scans
 * rings of cells around the point, widening until no unscanned cell can hold anything closer.
 * Distances use a local equirectangular projection around the query point (exact enough at city scale).
 */
export class RoadIndex {
  /** Per segment: lon/lat of both ends. */
  private readonly coords: Float64Array;
  private readonly featureOf: Int32Array;
  private readonly cells = new Map<string, number[]>();
  private readonly props: RoadsResponse['features'][number]['properties'][];

  constructor(
    features: RoadsResponse['features'],
    private readonly cellDeg = DEFAULT_CELL_DEG,
  ) {
    this.props = features.map((f) => f.properties);
    const total = features.reduce((s, f) => s + Math.max(0, f.geometry.coordinates.length - 1), 0);
    this.coords = new Float64Array(total * 4);
    this.featureOf = new Int32Array(total);
    let s = 0;
    features.forEach((f, fi) => {
      const c = f.geometry.coordinates;
      for (let i = 1; i < c.length; i++, s++) {
        const [ax, ay] = c[i - 1];
        const [bx, by] = c[i];
        this.coords.set([ax, ay, bx, by], s * 4);
        this.featureOf[s] = fi;
        // index the segment in every cell its bounding box touches (segments are short)
        for (let cx = this.cell(Math.min(ax, bx)); cx <= this.cell(Math.max(ax, bx)); cx++) {
          for (let cy = this.cell(Math.min(ay, by)); cy <= this.cell(Math.max(ay, by)); cy++) {
            const key = `${cx},${cy}`;
            const list = this.cells.get(key);
            if (list) list.push(s);
            else this.cells.set(key, [s]);
          }
        }
      }
    });
  }

  get segmentCount() {
    return this.featureOf.length;
  }

  private cell(deg: number) {
    return Math.floor(deg / this.cellDeg);
  }

  nearest(lat: number, lon: number): NearestRoad | null {
    const kx = Math.cos(lat * RAD) * RAD * EARTH_R; // meters per degree of longitude here
    const ky = RAD * EARTH_R;
    // any cell in ring k is at least (k - 1) cells away from the point
    const cellM = this.cellDeg * Math.min(kx, ky);
    const cx0 = this.cell(lon);
    const cy0 = this.cell(lat);
    let best = Infinity;
    let bestSeg = -1;
    for (let k = 0; k <= MAX_RINGS; k++) {
      if (bestSeg >= 0 && (k - 1) * cellM > best) break;
      for (let cx = cx0 - k; cx <= cx0 + k; cx++) {
        for (let cy = cy0 - k; cy <= cy0 + k; cy++) {
          if (Math.max(Math.abs(cx - cx0), Math.abs(cy - cy0)) !== k) continue; // ring only
          const list = this.cells.get(`${cx},${cy}`);
          if (!list) continue;
          for (const s of list) {
            const o = s * 4;
            const d = segmentDistance(
              (this.coords[o] - lon) * kx,
              (this.coords[o + 1] - lat) * ky,
              (this.coords[o + 2] - lon) * kx,
              (this.coords[o + 3] - lat) * ky,
            );
            if (d < best) [best, bestSeg] = [d, s];
          }
        }
      }
    }
    if (bestSeg < 0) return null;
    const p = this.props[this.featureOf[bestSeg]];
    return { name: p.name, road_class: p.road_class, distance_m: Math.round(best) };
  }
}

/** Distance from the origin to segment (a, b) in a plane. */
function segmentDistance(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
