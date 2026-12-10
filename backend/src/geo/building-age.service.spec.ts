import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BUILDINGS_TILE_ZOOM } from '../../../shared/contract';
import { BuildingAgeService, ringCentroid, tileBBox, toFootprint, validYear } from './building-age.service';

const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const features = (...props: Record<string, unknown>[]) =>
  okJson({ type: 'FeatureCollection', features: props.map((properties) => ({ type: 'Feature', properties })) });

// tile containing POINT(69.28972 41.35662) at zoom 17
const TILE = { x: 90763, y: 48969 };
const IN_TILE = { lat: 41.35662, lon: 69.28972 };

/** Square building around (lat, lon) as a WFS MultiPolygon with z = 0. */
function square(lat: number, lon: number, d = 0.0001) {
  return {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [lon - d, lat - d, 0],
          [lon + d, lat - d, 0],
          [lon + d, lat + d, 0],
          [lon - d, lat + d, 0],
          [lon - d, lat - d, 0],
        ],
      ],
    ],
  };
}

describe('BuildingAgeService', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  const create = (env: Record<string, string> = {}) =>
    new BuildingAgeService(new ConfigService({ AGE_TASHKENT_WFS_URL: 'http://wfs.test/ows', ...env }));

  describe('atPoint', () => {
    it('queries the WFS layer at the point (lon first) and returns year and floors', async () => {
      fetchMock.mockResolvedValueOnce(features({ data_uz: 1940, floors: 4 }));
      await expect(create().atPoint(41.35662, 69.28972)).resolves.toEqual({ year: 1940, floors: 4 });
      const url = new URL(fetchMock.mock.calls[0][0]);
      expect(url.origin + url.pathname).toBe('http://wfs.test/ows');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        service: 'WFS',
        request: 'GetFeature',
        typeName: 'age_tashkent:ho_tashkent_wgs',
        outputFormat: 'application/json',
        maxFeatures: '1',
        CQL_FILTER: 'INTERSECTS(geom,POINT(69.28972 41.35662))',
      });
      expect(fetchMock.mock.calls[0][1].signal).toBeDefined();
    });

    it.each([0, -200, null, '', 1799, 1950.5, 'abc'])('treats data_uz = %p as unknown', async (data_uz) => {
      fetchMock.mockResolvedValueOnce(features({ data_uz, floors: 5 }));
      await expect(create().atPoint(41.3, 69.2)).resolves.toEqual({ year: null, floors: 5 });
    });

    it('rejects a year in the future', async () => {
      fetchMock.mockResolvedValueOnce(features({ data_uz: new Date().getFullYear() + 1 }));
      await expect(create().atPoint(41.3, 69.2)).resolves.toEqual({ year: null, floors: null });
    });

    it('treats floors = 0 as unknown', async () => {
      fetchMock.mockResolvedValueOnce(features({ data_uz: 1975, floors: 0 }));
      await expect(create().atPoint(41.3, 69.2)).resolves.toEqual({ year: 1975, floors: null });
    });

    it('returns nulls for a point outside buildings and caches it', async () => {
      fetchMock.mockResolvedValueOnce(features());
      const svc = create();
      await expect(svc.atPoint(41.3, 69.2)).resolves.toEqual({ year: null, floors: null });
      await expect(svc.atPoint(41.300001, 69.200001)).resolves.toEqual({ year: null, floors: null });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('caches results by rounded coordinates', async () => {
      fetchMock.mockResolvedValueOnce(features({ data_uz: 1940, floors: 0 }));
      const svc = create();
      await svc.atPoint(41.35662, 69.28972);
      await expect(svc.atPoint(41.356621, 69.289721)).resolves.toEqual({ year: 1940, floors: null });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns nulls on failure, timeout or a bad response and does not cache them', async () => {
      const svc = create();
      fetchMock.mockResolvedValueOnce({ ok: false, status: 503 } as Response);
      await expect(svc.atPoint(41.3, 69.2)).resolves.toEqual({ year: null, floors: null });
      fetchMock.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      await expect(svc.atPoint(41.3, 69.2)).resolves.toEqual({ year: null, floors: null });
      fetchMock.mockResolvedValueOnce(okJson({ error: 'oops' }));
      await expect(svc.atPoint(41.3, 69.2)).resolves.toEqual({ year: null, floors: null });
      fetchMock.mockResolvedValueOnce(features({ data_uz: 1960 }));
      await expect(svc.atPoint(41.3, 69.2)).resolves.toEqual({ year: 1960, floors: null });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it('makes at most 4 upstream requests at a time', async () => {
      let active = 0;
      let peak = 0;
      fetchMock.mockImplementation(async () => {
        peak = Math.max(peak, ++active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return features({ data_uz: 2000 });
      });
      const svc = create();
      const res = await Promise.all(Array.from({ length: 10 }, (_, i) => svc.atPoint(41.3 + i * 0.001, 69.2)));
      expect(res.every((r) => r.year === 2000)).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(10);
      expect(peak).toBe(4);
    });

    it('does nothing when disabled', async () => {
      await expect(create({ BUILDING_AGE_ENABLED: 'false' }).atPoint(41.3, 69.2)).resolves.toEqual({
        year: null,
        floors: null,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('helpers', () => {
    it('validYear accepts 1800..current year integers, also as strings', () => {
      expect(validYear(1800)).toBe(1800);
      expect(validYear('1966')).toBe(1966);
      expect(validYear(new Date().getFullYear())).toBe(new Date().getFullYear());
      expect(validYear(undefined)).toBeNull();
    });

    it('tileBBox converts a slippy tile to lon/lat', () => {
      expect(tileBBox(0, 0, 1)).toEqual({ minLon: -180, maxLon: 0, minLat: 0, maxLat: expect.closeTo(85.0511288, 6) });
      const b = tileBBox(TILE.x, TILE.y, BUILDINGS_TILE_ZOOM);
      expect(b.minLon).toBeCloseTo(69.2880249, 6);
      expect(b.maxLon).toBeCloseTo(69.2907715, 6);
      expect(b.minLat).toBeCloseTo(41.3561955, 6);
      expect(b.maxLat).toBeCloseTo(41.3582571, 6);
    });

    it('ringCentroid is the area centroid, not the vertex average', () => {
      // L-shape: dense vertices on one side would pull a vertex average away
      const ring: [number, number][] = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2], [0, 0]];
      const [x, y] = ringCentroid(ring);
      expect(x).toBeCloseTo(5 / 6, 9);
      expect(y).toBeCloseTo(5 / 6, 9);
    });

    it('ringCentroid falls back to the vertex average for a degenerate ring', () => {
      expect(ringCentroid([[1, 1], [3, 3], [2, 2], [1, 1]])).toEqual([2, 2]);
    });

    it('toFootprint converts the outer ring to [lat, lon] rounded to 6 decimals and drops z', () => {
      const fp = toFootprint({
        properties: { data_uz: 1940, floors: 0 },
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [[69.1, 41.1, 0], [69.1000002, 41.1, 0], [69.1000002, 41.1000004, 0], [69.1, 41.1000004, 0], [69.1, 41.1, 0]],
              [[69.10000005, 41.10000005, 0], [69.1000001, 41.1000001, 0], [69.10000005, 41.1000001, 0]], // hole, ignored
            ],
            [[[70, 42], [70.1, 42], [70.1, 42.1], [70, 42]]], // second polygon, ignored
          ],
        },
      });
      expect(fp).toEqual({
        year: 1940,
        floors: null,
        center: [41.1000002, 69.1000001].map((v) => Math.round(v * 1e6) / 1e6),
        outline: [
          [41.1, 69.1],
          [41.1, 69.1],
          [41.1, 69.1],
          [41.1, 69.1],
          [41.1, 69.1],
        ],
      });
      const big = toFootprint({ properties: { data_uz: 1975, floors: 9 }, geometry: square(41.3, 69.2) })!;
      expect(big.center).toEqual([41.3, 69.2]);
      expect(big.outline[0]).toEqual([41.2999, 69.1999]);
      expect(big.floors).toBe(9);
    });

    it('toFootprint drops features without a valid year or geometry', () => {
      expect(toFootprint({ properties: { data_uz: 0 }, geometry: square(41.3, 69.2) })).toBeNull();
      expect(toFootprint({ properties: { data_uz: 1975 }, geometry: null })).toBeNull();
    });
  });

  describe('tile', () => {
    const bboxFeatures = () =>
      okJson({
        type: 'FeatureCollection',
        features: [
          { properties: { data_uz: 1940, floors: 0 }, geometry: square(IN_TILE.lat, IN_TILE.lon) },
          { properties: { data_uz: 2015, floors: 12 }, geometry: { type: 'Polygon', coordinates: square(41.357, 69.289).coordinates[0] } },
          { properties: { data_uz: -200, floors: 5 }, geometry: square(41.357, 69.2895) }, // unknown year
          { properties: { data_uz: null, floors: 5 }, geometry: square(41.357, 69.2896) },
          { properties: { data_uz: 1980, floors: 4 }, geometry: square(41.3565, 69.2870) }, // centroid in the next tile
        ],
      });

    it('returns buildings with a valid year whose centroid lies in the tile', async () => {
      fetchMock.mockResolvedValueOnce(bboxFeatures());
      const res = await create().tile(TILE.x, TILE.y);
      expect(res).toMatchObject({ z: BUILDINGS_TILE_ZOOM, ...TILE });
      expect(res.buildings).toEqual([
        expect.objectContaining({ year: 1940, floors: null, center: [IN_TILE.lat, IN_TILE.lon] }),
        expect.objectContaining({ year: 2015, floors: 12, center: [41.357, 69.289] }),
      ]);
      expect(res.buildings[0].outline).toHaveLength(5);
      const url = new URL(fetchMock.mock.calls[0][0]);
      expect(url.searchParams.get('bbox')).toBe('69.28802490234375,41.35619553438905,69.290771484375,41.358257131378124,EPSG:4326');
      expect(url.searchParams.get('propertyName')).toBe('data_uz,floors,geom');
      expect(Number(url.searchParams.get('maxFeatures'))).toBeGreaterThanOrEqual(1000);
    });

    it('caches tiles', async () => {
      fetchMock.mockResolvedValueOnce(bboxFeatures());
      const svc = create();
      await svc.tile(TILE.x, TILE.y);
      const again = await svc.tile(TILE.x, TILE.y);
      expect(again.buildings).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('shares one upstream request between concurrent callers', async () => {
      fetchMock.mockResolvedValueOnce(bboxFeatures());
      const svc = create();
      const [a, b] = await Promise.all([svc.tile(TILE.x, TILE.y), svc.tile(TILE.x, TILE.y)]);
      expect(a.buildings).toHaveLength(2);
      expect(b.buildings).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns an empty list on upstream failure and does not cache it', async () => {
      const svc = create();
      fetchMock.mockRejectedValueOnce(new Error('timeout'));
      await expect(svc.tile(TILE.x, TILE.y)).resolves.toEqual({ z: BUILDINGS_TILE_ZOOM, ...TILE, buildings: [] });
      fetchMock.mockResolvedValueOnce(bboxFeatures());
      expect((await svc.tile(TILE.x, TILE.y)).buildings).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('rejects tiles outside Tashkent with 400 without calling the upstream', async () => {
      const svc = create();
      await expect(svc.tile(0, 0)).rejects.toThrow(BadRequestException);
      await expect(svc.tile(TILE.x + 1000, TILE.y)).rejects.toThrow(BadRequestException); // ~2.7° east
      await expect(svc.tile(TILE.x, TILE.y + 1000)).rejects.toThrow(BadRequestException);
      await expect(svc.tile(-1, TILE.y)).rejects.toThrow(BadRequestException);
      await expect(svc.tile(2 ** BUILDINGS_TILE_ZOOM, TILE.y)).rejects.toThrow(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns an empty list without calling the upstream when disabled', async () => {
      const res = await create({ BUILDING_AGE_ENABLED: 'false' }).tile(TILE.x, TILE.y);
      expect(res.buildings).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
