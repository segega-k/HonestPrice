import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { CONTRACT_VERSION, type Prediction } from '../../shared/contract';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CurrencyService } from '../src/currency/currency.service';
import { MlClient } from '../src/estimate/ml.client';
import { GeocoderService } from '../src/geo/geocoder.service';

const PREDICTION: Prediction = {
  price_usd: 78000,
  low_usd: 71000,
  high_usd: 85000,
  base_usd: 65000,
  contributions: [{ feature: 'district', impact_usd: 13000 }],
  model_version: 'fake-1',
};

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
        building: { year_built: 2015, floors_total: 9 },
      });
    });

    it('returns 422 outside Tashkent', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/lookup').query(OUTSIDE).expect(422);
    });

    it('returns 400 for invalid coordinates', async () => {
      await request(app.getHttpServer()).get('/api/v1/geo/lookup').query({ lat: 'abc', lon: 69.2 }).expect(400);
    });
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
        model_version: 'fake-1',
        estimate: { price_usd: 78000, price_uzs: 975_000_000, low_usd: 71000, high_usd: 85000 },
        offer_check: { offered_usd: 90000, verdict: 'above_market' },
        explanation: { base_usd: 65000, factors: [{ feature: 'district', impact_usd: 13000 }] },
        location: { district: { code: 'yunusabad' } },
        derived_fields: ['year_built', 'is_new_building'],
      });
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
      expect.arrayContaining(['/api/v1/estimate', '/api/v1/geo/search', '/api/v1/geo/metro', '/api/v1/geo/districts']),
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

  it('does not limit /health', async () => {
    for (let i = 0; i < 130; i++) {
      await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    }
  });
});
