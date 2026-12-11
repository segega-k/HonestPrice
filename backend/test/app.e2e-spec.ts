import { BadRequestException, INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { BUILDINGS_TILE_ZOOM, CONTRACT_VERSION, ROAD_CLASSES, type BuildingFootprint, type Prediction } from '../../shared/contract';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CurrencyService } from '../src/currency/currency.service';
import { MlClient } from '../src/estimate/ml.client';
import { BuildingAgeService } from '../src/geo/building-age.service';
import { GeocoderService } from '../src/geo/geocoder.service';

const PREDICTION: Prediction = {
  price_usd: 78000,
  low_usd: 71000,
  high_usd: 85000,
  base_usd: 65000,
  contributions: [{ feature: 'district', impact_usd: 13000 }],
  model_version: 'fake-1',
  model_id: 'v1',
  base_scope: 'market',
};

const BUILDING: BuildingFootprint = {
  year: 1940,
  floors: null,
  center: [41.35662, 69.28972],
  outline: [
    [41.3565, 69.2896],
    [41.3565, 69.2898],
    [41.3567, 69.2898],
    [41.3565, 69.2896],
  ],
};
const TILE = { x: 90763, y: 48969 };

/** Exactly the ModelFeatures keys (shared/contract.ts): the columns the ML team's model reads. */
const MODEL_FEATURE_KEYS = [
  'area_m2',
  'city',
  'description',
  'district_norm',
  'floor',
  'land_area_sotka',
  'latitude',
  'longitude',
  'property_type',
  'rooms',
  'title',
  'total_floors',
];

const IN_CITY = { lat: 41.3668, lon: 69.2923 }; // Yunusobod metro
const OUTSIDE = { lat: 41.5, lon: 69.6 };

/** Fakes for everything that would go over the network. */
function fakes() {
  return {
    ml: {
      predict: jest.fn(async () => PREDICTION),
      health: jest.fn(async () => ({ status: 'ok', model_version: 'fake-1' })),
    },
    geocoder: {
      reverse: jest.fn(async () => ({ address: 'ул. Амира Темура, 1', year_built: 2015, floors_total: 9 })),
      search: jest.fn(async () => [
        { label: 'проспект Амира Темура, Юнусабад', ...IN_CITY },
        { label: 'где-то за городом', ...OUTSIDE },
      ]),
    },
    buildingAge: {
      atPoint: jest.fn(async () => ({ year: 1962 as number | null, floors: null as number | null })),
      tile: jest.fn(async (x: number, y: number) => {
        if (x !== TILE.x) throw new BadRequestException('Тайл находится за пределами Ташкента');
        return { z: BUILDINGS_TILE_ZOOM, x, y, buildings: [BUILDING] };
      }),
    },
    currency: {
      usdRate: jest.fn(async () => ({ usd_uzs: 12500, date: '2026-12-10', source: 'cbu' as const })),
    },
  };
}

async function createApp(f: ReturnType<typeof fakes>): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MlClient)
    .useValue(f.ml)
    .overrideProvider(GeocoderService)
    .useValue(f.geocoder)
    .overrideProvider(BuildingAgeService)
    .useValue(f.buildingAge)
    .overrideProvider(CurrencyService)
    .useValue(f.currency)
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

const estimateBody = () => ({
  location: IN_CITY,
  property_type: 'apartment',
  rooms: 2,
  total_area: 55,
  floor: 4,
  floors_total: 9,
  offered_price: { amount: 90000, currency: 'USD' },
});

describe('HonestPrice API (e2e)', () => {
  let app: INestApplication<App>;
  let f: ReturnType<typeof fakes>;

  beforeAll(async () => {
    f = fakes();
    app = await createApp(f);
  });
  afterAll(() => app.close());

  it('GET /api/v1/health', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', contract_version: CONTRACT_VERSION, ml: expect.any(Object) });
  });

  it('GET /api/v1/options', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/options').expect(200);
    expect(res.body.contract_version).toBe(CONTRACT_VERSION);
    expect(res.body.districts).toHaveLength(13);
    expect(res.body.layouts).toContainEqual({ value: 'studio', label: 'Студия' });
  });

  describe('GET /api/v1/geo/lookup', () => {
    it('returns location info for a point in the city', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/geo/lookup').query(IN_CITY).expect(200);
      expect(res.body).toMatchObject({
        ...IN_CITY,
        address: 'ул. Амира Темура, 1',
        district: { code: 'yunusabad', name: 'Юнусабадский район' },
        nearest_metro: { name: expect.any(String), distance_m: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) },
        nearest_school: { name: expect.any(String), distance_m: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) },
        nearest_mall: { name: expect.any(String), distance_m: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) },
        nearest_market: { name: expect.any(String), distance_m: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) },
        nearest_hospital: { name: expect.any(String), distance_m: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) },
        nearest_major_road: { name: expect.anything(), road_class: expect.any(String), distance_m: expect.any(Number) },
        building: { year_built: 1962, floors_total: 9, year_source: 'age_tashkent' },
      });
      expect(ROAD_CLASSES).toContain(res.body.nearest_major_road.road_class);
      expect(f.buildingAge.atPoint).toHaveBeenLastCalledWith(IN_CITY.lat, IN_CITY.lon);
    });

    it('falls back to OSM tags when Age Tashkent has no year', async () => {
      f.buildingAge.atPoint.mockResolvedValueOnce({ year: null, floors: 5 });
      const res = await request(app.getHttpServer()).get('/api/v1/geo/lookup').query(IN_CITY).expect(200);
      expect(res.body.building).toEqual({ year_built: 2015, floors_total: 5, year_source: 'osm' });
    });

    it('returns null year_source when no source knows the year', async () => {
      f.buildingAge.atPoint.mockResolvedValueOnce({ year: null, floors: null });
      f.geocoder.reverse.mockResolvedValueOnce({ address: null, year_built: null, floors_total: null } as any);
      const res = await request(app.getHttpServer()).get('/api/v1/geo/lookup').query(IN_CITY).expect(200);
      expect(res.body.building).toEqual({ year_built: null, floors_total: null, year_source: null });
    });

    it('returns 422 outside Tashkent', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/lookup').query(OUTSIDE).expect(422);
    });

    it('returns 400 for invalid coordinates', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/lookup').query({ lat: 'abc', lon: 69.2 }).expect(400);
    });
  });

  describe('GET /api/v1/geo/buildings', () => {
    it('returns buildings of a tile', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/geo/buildings').query(TILE).expect(200);
      expect(res.body).toEqual({ z: BUILDINGS_TILE_ZOOM, ...TILE, buildings: [BUILDING] });
      expect(f.buildingAge.tile).toHaveBeenLastCalledWith(TILE.x, TILE.y);
    });

    it('validates x and y', async () => {
      const get = (q: object) => request(app.getHttpServer()).get('/api/v1/geo/buildings').query(q);
      await get({}).expect(400);
      await get({ x: TILE.x }).expect(400);
      await get({ x: 'abc', y: TILE.y }).expect(400);
      await get({ x: 1.5, y: TILE.y }).expect(400);
      await get({ x: -1, y: TILE.y }).expect(400);
      await get({ x: 2 ** BUILDINGS_TILE_ZOOM, y: TILE.y }).expect(400);
    });

    it('returns 400 for a tile outside Tashkent', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/buildings').query({ x: 0, y: 0 }).expect(400);
    });
  });

  describe('GET /api/v1/geo/pois', () => {
    it.each(['school', 'mall', 'market', 'hospital'])('returns %s points', async (kind) => {
      const res = await request(app.getHttpServer()).get('/api/v1/geo/pois').query({ kind }).expect(200);
      expect(res.body.length).toBeGreaterThan(10);
      expect(res.body[0]).toEqual({ name: expect.any(String), lat: expect.any(Number), lon: expect.any(Number) });
    });

    it('returns 400 for an unknown kind', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/pois').query({ kind: 'pharmacy' }).expect(400);
      await request(app.getHttpServer()).get('/api/v1/geo/pois').expect(400);
    });
  });

  it('GET /api/v1/geo/roads returns gzip-compressed, cacheable GeoJSON', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/geo/roads')
      .set('Accept-Encoding', 'gzip')
      .expect(200)
      .expect('Content-Type', /application\/json/)
      .expect('Content-Encoding', 'gzip')
      .expect('Cache-Control', /max-age=\d+/);
    expect(res.body.type).toBe('FeatureCollection');
    expect(res.body.features.length).toBeGreaterThan(1000);
    const f = res.body.features[0];
    expect(f.geometry.type).toBe('LineString');
    expect(ROAD_CLASSES).toContain(f.properties.road_class);
    expect(f.geometry.coordinates[0]).toEqual([expect.any(Number), expect.any(Number)]);
  });

  it('GET /api/v1/geo/metro', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/geo/metro').expect(200);
    expect(res.body).toHaveLength(49);
    expect(res.body[0]).toEqual({ name: expect.any(String), lat: expect.any(Number), lon: expect.any(Number) });
  });

  it('GET /api/v1/geo/districts', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/geo/districts').expect(200);
    expect(res.body.type).toBe('FeatureCollection');
    expect(res.body.features).toHaveLength(13);
    expect(res.body.features[0].properties).toEqual({ code: expect.any(String), name: expect.any(String) });
    expect(res.body.features[0].geometry.type).toBe('MultiPolygon');
  });

  describe('GET /api/v1/geo/search', () => {
    it('returns geocoder results inside Tashkent only', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/geo/search').query({ q: '  Амира Темура ' }).expect(200);
      expect(res.body).toEqual([{ label: 'проспект Амира Темура, Юнусабад', ...IN_CITY }]);
      expect(f.geocoder.search).toHaveBeenLastCalledWith('Амира Темура');
    });

    it('validates q length', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/search').expect(400);
      await request(app.getHttpServer()).get('/api/v1/geo/search').query({ q: 'ab' }).expect(400);
      await request(app.getHttpServer()).get('/api/v1/geo/search').query({ q: 'x'.repeat(201) }).expect(400);
    });
  });

  describe('POST /api/v1/estimate', () => {
    it('returns an estimate', async () => {
      const res = await request(app.getHttpServer()).post('/api/v1/estimate').send(estimateBody()).expect(200);
      expect(res.body).toMatchObject({
        contract_version: CONTRACT_VERSION,
        model_id: 'v1',
        model_version: 'fake-1',
        estimate: { price_usd: 78000, price_uzs: 975_000_000, low_usd: 71000, high_usd: 85000 },
        offer_check: { offered_usd: 90000, verdict: 'above_market' },
        explanation: { base_usd: 65000, base_scope: 'market', factors: [{ feature: 'district', impact_usd: 13000 }] },
        location: { district: { code: 'yunusabad' } },
        derived_fields: ['year_built', 'is_new_building'],
      });
      // the ML request: exactly the model's columns; the map data travels inside the description text
      const sent = (f.ml.predict.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0];
      expect(Object.keys(sent).sort()).toEqual(MODEL_FEATURE_KEYS);
      expect(sent).toMatchObject({ city: 'Toshkent', district_norm: 'Юнусабадский район', title: '' });
      expect(sent.description).toMatch(/Год постройки: \d{4}\. .*Рядом: метро «.+» — [\d,]+ к?м; школа/);
    });

    it("passes the user's description to the model first", async () => {
      await request(app.getHttpServer())
        .post('/api/v1/estimate')
        .send({ ...estimateBody(), description: 'Евроремонт, вид на парк' })
        .expect(200);
      const sent = (f.ml.predict.mock.calls.at(-1) as unknown as [{ description: string }])[0];
      expect(sent.description.startsWith('Евроремонт, вид на парк\n')).toBe(true);
    });

    it('returns 400 for a too long description', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/estimate')
        .send({ ...estimateBody(), description: 'x'.repeat(2001) })
        .expect(400);
    });

    it('passes the chosen model to the ML service and rejects unknown ones', async () => {
      await request(app.getHttpServer()).post('/api/v1/estimate').send({ ...estimateBody(), model: 'v2' }).expect(200);
      expect((f.ml.predict.mock.calls.at(-1) as unknown[])[1]).toBe('v2');
      await request(app.getHttpServer()).post('/api/v1/estimate').send({ ...estimateBody(), model: 'v9' }).expect(400);
    });

    it('returns 400 for an invalid body', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/estimate')
        .send({ ...estimateBody(), rooms: 0, unknown_field: 1 })
        .expect(400);
      expect(res.body.message).toEqual(expect.arrayContaining([expect.stringMatching(/rooms/)]));
    });

    it('returns 400 for inconsistent data', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/estimate')
        .send({ ...estimateBody(), floor: 12 })
        .expect(400);
    });

    it('returns 422 outside Tashkent', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/estimate')
        .send({ ...estimateBody(), location: OUTSIDE })
        .expect(422);
    });

    it('returns 503 when the ML service is unavailable', async () => {
      f.ml.predict.mockRejectedValueOnce(new ServiceUnavailableException('Сервис модели недоступен, попробуйте позже'));
      await request(app.getHttpServer()).post('/api/v1/estimate').send(estimateBody()).expect(503);
    });
  });

  it('serves OpenAPI docs', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/api/v1/estimate', '/api/v1/geo/search', '/api/v1/geo/buildings', '/api/v1/geo/pois', '/api/v1/geo/roads', '/api/v1/geo/metro', '/api/v1/geo/districts']),
    );
    expect(res.body.components.schemas.EstimateRequestDto).toBeDefined();
  });
});

describe('Rate limiting (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp(fakes());
  });
  afterAll(() => app.close());

  it('limits GET /geo/search to 30 requests per minute', async () => {
    for (let i = 0; i < 30; i++) {
      await request(app.getHttpServer()).get('/api/v1/geo/search').query({ q: 'Чиланзар' }).expect(200);
    }
    await request(app.getHttpServer()).get('/api/v1/geo/search').query({ q: 'Чиланзар' }).expect(429);
    // other routes have their own, higher limit
    await request(app.getHttpServer()).get('/api/v1/geo/metro').expect(200);
  });

  it('gives /geo/buildings a higher limit for map tiles', async () => {
    for (let i = 0; i < 130; i++) {
      await request(app.getHttpServer()).get('/api/v1/geo/buildings').query(TILE).expect(200);
    }
  });

  it('does not limit /health', async () => {
    for (let i = 0; i < 130; i++) {
      await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    }
  });
});
