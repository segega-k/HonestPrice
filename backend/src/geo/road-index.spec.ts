import type { RoadsResponse } from '../../../shared/contract';
import { RoadIndex } from './road-index';

type Road = RoadsResponse['features'][number];
const road = (coordinates: [number, number][], name: string | null = 'Тестовая', road_class: Road['properties']['road_class'] = 'primary'): Road => ({
  type: 'Feature',
  properties: { road_class, name },
  geometry: { type: 'LineString', coordinates },
});

const M_PER_DEG_LAT = (6_371_000 * Math.PI) / 180; // ~111 195 m

describe('RoadIndex', () => {
  // east-west road along lat 41.3 from lon 69.20 to 69.30
  const index = new RoadIndex([road([[69.2, 41.3], [69.25, 41.3], [69.3, 41.3]], 'Широтная', 'trunk')]);

  it('returns ~0 m for a point exactly on a road (also on a vertex)', () => {
    expect(index.nearest(41.3, 69.2234)).toEqual({ name: 'Широтная', road_class: 'trunk', distance_m: 0 });
    expect(index.nearest(41.3, 69.25)?.distance_m).toBe(0);
  });

  it('measures the perpendicular distance to a segment', () => {
    expect(index.nearest(41.301, 69.27)?.distance_m).toBe(Math.round(0.001 * M_PER_DEG_LAT)); // 111 m
  });

  it('measures the distance to the end point beyond the segment', () => {
    const kx = Math.cos((41.3 * Math.PI) / 180) * M_PER_DEG_LAT;
    expect(index.nearest(41.3, 69.31)?.distance_m).toBe(Math.round(0.01 * kx));
  });

  it('widens the search through empty cells until it finds a road', () => {
    // ~0.2° (22 km) north: 20 empty rings of 0.01° cells
    const r = index.nearest(41.5, 69.25);
    expect(r?.name).toBe('Широтная');
    expect(r!.distance_m).toBeCloseTo(0.2 * M_PER_DEG_LAT, -1);
  });

  it('finds a closer road in a farther ring than the first hit', () => {
    // point in cell (6925, 4130) near its east edge; road A is in the same cell 0.009° away,
    // road B is in the next cell to the east, only 0.0002° away
    const idx = new RoadIndex([
      road([[69.2505, 41.3005], [69.2505, 41.3095]], 'A'),
      road([[69.2601, 41.30], [69.2601, 41.31]], 'B'),
    ]);
    expect(idx.nearest(41.305, 69.2599)?.name).toBe('B');
  });

  it('picks the right road among many, matching a brute-force scan', () => {
    const roads: Road[] = [];
    let seed = 42;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 200; i++) {
      const lon = 69.1 + rnd() * 0.35;
      const lat = 41.2 + rnd() * 0.2;
      roads.push(road([[lon, lat], [lon + (rnd() - 0.5) * 0.02, lat + (rnd() - 0.5) * 0.02]], `r${i}`));
    }
    const idx = new RoadIndex(roads);
    const brute = new RoadIndex(roads, 10); // one huge cell = scan everything
    for (let i = 0; i < 300; i++) {
      const lat = 41.15 + rnd() * 0.3;
      const lon = 69.05 + rnd() * 0.45;
      expect(idx.nearest(lat, lon)).toEqual(brute.nearest(lat, lon));
    }
  });

  it('returns null when there are no roads', () => {
    expect(new RoadIndex([]).nearest(41.3, 69.2)).toBeNull();
  });
});
