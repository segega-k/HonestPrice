import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import type { ModelFeatures, Prediction } from '../../../shared/contract';
import type { CurrencyService } from '../currency/currency.service';
import type { BuildingAgeResult, BuildingAgeService } from '../geo/building-age.service';
import type { GeoService } from '../geo/geo.service';
import type { GeocoderService, ReverseGeocodeResult } from '../geo/geocoder.service';
import type { EstimateRequestDto } from './estimate.dto';
import { EstimateService } from './estimate.service';
import type { MlClient } from './ml.client';

const RATE = 12500;
const PREDICTION: Prediction = {
  price_usd: 78000,
  low_usd: 71000,
  high_usd: 85000,
  base_usd: 65000,
  contributions: [
    { feature: 'renovation', impact_usd: 4500 },
    { feature: 'district', impact_usd: 8500 },
  ],
  model_version: 'test-1',
  model_id: 'v1',
  base_scope: 'market',
};

function setup(
  rev: Partial<ReverseGeocodeResult> = {},
  district: GeoService['district'] | null = null,
  age: Partial<BuildingAgeResult> = {},
) {
  const geo = {
    district: district ?? jest.fn(() => ({ code: 'yunusabad', name: 'Юнусабадский район' })),
    nearestMetro: jest.fn(() => ({ name: 'Юнусабад', distance_m: 781, lat: 41.3668, lon: 69.2923 })),
    nearestSchool: jest.fn(() => ({ name: 'Школа №1', distance_m: 250, lat: 41.365, lon: 69.29 })),
    nearestMall: jest.fn(() => null),
    nearestMarket: jest.fn(() => null),
    nearestHospital: jest.fn(() => null),
    nearestMajorRoad: jest.fn(() => ({ name: 'проспект Амира Темура', road_class: 'primary', distance_m: 120 })),
    distanceToCenterKm: jest.fn(() => 5.51),
  } as unknown as GeoService;
  const geocoder = {
    reverse: jest.fn(async () => ({ address: 'ул. Тестовая, 1', year_built: null, floors_total: null, ...rev })),
  } as unknown as GeocoderService;
  const buildingAge = {
    atPoint: jest.fn(async () => ({ year: null, floors: null, ...age })),
  } as unknown as BuildingAgeService;
  const currency = {
    usdRate: jest.fn(async () => ({ usd_uzs: RATE, date: '2026-12-10', source: 'cbu' as const })),
  } as unknown as CurrencyService;
  const predict = jest.fn(async (_f: ModelFeatures, _model?: string) => PREDICTION);
  const ml = { predict } as unknown as MlClient;
  return { service: new EstimateService(geo, geocoder, buildingAge, currency, ml), predict };
}

const apartment = (over: Partial<EstimateRequestDto> = {}): EstimateRequestDto =>
  ({
    location: { lat: 41.3668, lon: 69.2923 },
    property_type: 'apartment',
    rooms: 2,
    total_area: 55,
    floor: 4,
    floors_total: 9,
    ...over,
  }) as EstimateRequestDto;

const house = (over: Partial<EstimateRequestDto> = {}): EstimateRequestDto =>
  apartment({ property_type: 'house', rooms: 4, total_area: 150, floor: null, floors_total: 2, ...over });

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

/** The listing text the backend sent to the model in the first call. */
const sentText = (predict: jest.Mock) => (predict.mock.calls[0][0] as ModelFeatures).description;

describe('EstimateService', () => {
  it('sends the ML service exactly the model columns; everything else goes into the description', async () => {
    const { service, predict } = setup({ year_built: 1980, floors_total: 9 }, null, { year: 1975, floors: 5 });
    await service.estimate(apartment());
    expect(Object.keys(predict.mock.calls[0][0]).sort()).toEqual(MODEL_FEATURE_KEYS);
  });

  describe('consistency checks', () => {
    it('rejects a studio with rooms != 1', async () => {
      const { service, predict } = setup();
      await expect(service.estimate(apartment({ layout: 'studio', rooms: 2 }))).rejects.toThrow(BadRequestException);
      expect(predict).not.toHaveBeenCalled();
    });

    it('accepts a studio with 1 room', async () => {
      const { service } = setup();
      await expect(service.estimate(apartment({ layout: 'studio', rooms: 1, total_area: 30 }))).resolves.toBeDefined();
    });

    it('rejects floor > floors_total', async () => {
      const { service } = setup();
      await expect(service.estimate(apartment({ floor: 10, floors_total: 9 }))).rejects.toThrow(BadRequestException);
    });

    it('rejects living + kitchen > total area', async () => {
      const { service } = setup();
      await expect(service.estimate(apartment({ living_area: 45, kitchen_area: 15 }))).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects an apartment over 500 m² (houses go up to 2000)', async () => {
      const { service } = setup();
      await expect(service.estimate(apartment({ total_area: 600, rooms: 6 }))).rejects.toThrow(BadRequestException);
      await expect(service.estimate(house({ total_area: 600, rooms: 6 }))).resolves.toBeDefined();
    });

    it('returns 422 for a point outside Tashkent', async () => {
      const { service } = setup({}, () => null);
      await expect(service.estimate(apartment())).rejects.toThrow(UnprocessableEntityException);
    });
  });

  describe('features sent to the ML service', () => {
    it('maps the form to the model columns for a house', async () => {
      const { service, predict } = setup();
      await service.estimate(
        house({ floor: 2, layout: 'separate', balcony: 'loggia', is_new_building: true, has_elevator: true, land_area: 6 }),
      );
      expect(predict.mock.calls[0][0]).toMatchObject({
        property_type: 'house',
        area_m2: 150,
        rooms: 4,
        floor: null,
        total_floors: 2,
        land_area_sotka: 6,
        title: '',
      });
      // apartment-only answers are not written for a house
      expect(sentText(predict)).not.toMatch(/лоджия|Новостройка|лифт|Планировка/i);
    });

    it('maps the form to the model columns for an apartment', async () => {
      const { service, predict } = setup();
      await service.estimate(apartment({ land_area: 6, layout: 'euro_2', has_elevator: true }));
      expect(predict.mock.calls[0][0]).toMatchObject({ land_area_sotka: null, floor: 4, total_floors: 9, area_m2: 55 });
      expect(sentText(predict)).toContain('Планировка: евродвушка.');
      expect(sentText(predict)).toContain('Есть лифт.');
    });

    it('adds the location and writes every distance into the description', async () => {
      const { service, predict } = setup();
      await service.estimate(apartment());
      expect(predict.mock.calls[0][0]).toMatchObject({
        latitude: 41.3668,
        longitude: 69.2923,
        city: 'Toshkent',
        district_norm: 'Юнусабадский район',
      });
      const text = sentText(predict);
      expect(text).toContain('метро «Юнусабад» — 780 м');
      expect(text).toContain('школа «Школа №1» — 250 м');
      expect(text).toContain('крупная дорога «проспект Амира Темура» — 120 м');
      expect(text).toContain('до центра города — 5,5 км');
    });

    it("puts the user's own description first", async () => {
      const { service, predict } = setup();
      await service.estimate(apartment({ description: '  Вид на парк, тихий двор.  ', renovation: 'euro' }));
      const text = sentText(predict);
      expect(text.startsWith('Вид на парк, тихий двор.\n')).toBe(true);
      expect(text).toContain('Евроремонт.');
    });
  });

  describe('response', () => {
    it('builds the estimate with UZS price, price per m² and sorted factors', async () => {
      const { service } = setup();
      const r = await service.estimate(apartment());
      expect(r.estimate).toEqual({
        price_usd: 78000,
        price_uzs: 975_000_000,
        price_per_m2_usd: 1418,
        low_usd: 71000,
        high_usd: 85000,
      });
      expect(r.offer_check).toBeNull();
      expect(r.explanation.base_usd).toBe(65000);
      expect(r.explanation.factors.map((f) => f.feature)).toEqual(['district', 'renovation']);
      expect(r.explanation.factors[0]).toMatchObject({ label: 'Район', value: 'Юнусабадский район' });
      expect(r.location.nearest_metro).toEqual({ name: 'Юнусабад', distance_m: 781, lat: 41.3668, lon: 69.2923 });
    });

    it('sums what the form does not ask about into «Прочие факторы», last, keeping the total', async () => {
      const { service, predict } = setup();
      predict.mockResolvedValueOnce({
        ...PREDICTION,
        contributions: [
          { feature: 'area', impact_usd: 9000 },
          { feature: 'listing', impact_usd: 2500 },
          { feature: 'urgent', impact_usd: -1000 },
          { feature: 'first_line', impact_usd: 400 },
          { feature: 'district', impact_usd: 2100 },
        ],
      });
      const r = await service.estimate(apartment());
      expect(r.explanation.factors.map((f) => f.feature)).toEqual(['area', 'district', 'other']);
      expect(r.explanation.factors.at(-1)).toEqual({ feature: 'other', label: 'Прочие факторы', value: '', impact_usd: 1900 });
      const sum = r.explanation.base_usd + r.explanation.factors.reduce((t, f) => t + f.impact_usd, 0);
      expect(sum).toBe(r.estimate.price_usd);
    });

    it('shows first line for a house and new building only for an apartment', async () => {
      const contributions: Prediction['contributions'] = [
        { feature: 'first_line', impact_usd: 6000 },
        { feature: 'new_building', impact_usd: 7000 },
      ];
      const h = setup();
      h.predict.mockResolvedValueOnce({ ...PREDICTION, contributions });
      const rh = await h.service.estimate(house({ is_first_line: true }));
      expect(rh.explanation.factors.map((f) => [f.feature, f.value])).toEqual([
        ['first_line', 'Да'],
        ['other', ''],
      ]);
      const a = setup();
      a.predict.mockResolvedValueOnce({ ...PREDICTION, contributions });
      const ra = await a.service.estimate(apartment());
      expect(ra.explanation.factors.map((f) => f.feature)).toEqual(['new_building', 'other']);
    });

    it('uses v1 by default and passes the chosen model to the ML service', async () => {
      const { service, predict } = setup();
      await service.estimate(apartment());
      expect(predict.mock.calls[0][1]).toBe('v1');
      predict.mockResolvedValueOnce({ ...PREDICTION, model_id: 'v2', base_scope: 'district' });
      const r = await service.estimate(apartment({ model: 'v2' }));
      expect(predict.mock.calls[1][1]).toBe('v2');
      expect(r.model_id).toBe('v2');
      expect(r.explanation.base_scope).toBe('district');
    });

    it('has no «Прочие факторы» when every factor is about the form', async () => {
      const { service } = setup();
      const r = await service.estimate(apartment());
      expect(r.explanation.factors.some((f) => f.feature === 'other')).toBe(false);
    });

    it('converts an offered price in UZS and flags it above market', async () => {
      const { service } = setup();
      const r = await service.estimate(apartment({ offered_price: { amount: 90000 * RATE, currency: 'UZS' } }));
      expect(r.offer_check).toEqual({ offered_usd: 90000, diff_usd: 12000, diff_percent: 15.4, verdict: 'above_market' });
    });

    it('gives fair / below_market verdicts for USD offers', async () => {
      const { service } = setup();
      const fair = await service.estimate(apartment({ offered_price: { amount: 80000, currency: 'USD' } }));
      expect(fair.offer_check?.verdict).toBe('fair');
      const below = await service.estimate(apartment({ offered_price: { amount: 70000, currency: 'USD' } }));
      expect(below.offer_check).toMatchObject({ verdict: 'below_market', diff_usd: -8000, diff_percent: -10.3 });
    });
  });

  describe('derived_fields', () => {
    const recentYear = new Date().getFullYear() - 2;

    it('fills year_built from OSM and derives is_new_building', async () => {
      const { service, predict } = setup({ year_built: recentYear });
      const r = await service.estimate(apartment());
      expect(r.derived_fields).toEqual(['year_built', 'is_new_building']);
      expect(sentText(predict)).toContain(`Год постройки: ${recentYear}. `);
      expect(sentText(predict)).toContain('Новостройка.');
      expect(r.location.building.year_built).toBe(recentYear);
    });

    it('prefers the Age Tashkent year over OSM', async () => {
      const { service, predict } = setup({ year_built: recentYear, floors_total: 5 }, null, { year: 1962, floors: 4 });
      const r = await service.estimate(apartment());
      expect(r.derived_fields).toEqual(['year_built', 'is_new_building']);
      expect(sentText(predict)).toContain('Год постройки: 1962.');
      expect(sentText(predict)).toContain('Вторичный фонд.');
      expect(r.location.building).toEqual({ year_built: 1962, floors_total: 4, year_source: 'age_tashkent' });
    });

    it('falls back to OSM tags with year_source osm', async () => {
      const { service } = setup({ year_built: 1985, floors_total: 9 }, null, { year: null, floors: null });
      const r = await service.estimate(apartment({ year_built: 1985 }));
      expect(r.location.building).toEqual({ year_built: 1985, floors_total: 9, year_source: 'osm' });
    });

    it('takes floors from OSM when Age Tashkent has only the year', async () => {
      const { service } = setup({ floors_total: 9 }, null, { year: 1975 });
      const r = await service.estimate(apartment());
      expect(r.location.building).toEqual({ year_built: 1975, floors_total: 9, year_source: 'age_tashkent' });
    });

    it('derives is_new_building = false for an old building', async () => {
      const { service, predict } = setup();
      const r = await service.estimate(apartment({ year_built: 1975 }));
      expect(r.derived_fields).toEqual(['is_new_building']);
      expect(sentText(predict)).toContain('Вторичный фонд.');
    });

    it('keeps user-provided values and derives nothing', async () => {
      const { service, predict } = setup({ year_built: recentYear });
      const r = await service.estimate(apartment({ year_built: 1990, is_new_building: false }));
      expect(r.derived_fields).toEqual([]);
      expect(sentText(predict)).toContain('Год постройки: 1990.');
      expect(r.location.building).toMatchObject({ year_built: 1990, year_source: null });
    });

    it('derives nothing when the year is unknown', async () => {
      const { service, predict } = setup();
      const r = await service.estimate(apartment());
      expect(r.derived_fields).toEqual([]);
      expect(sentText(predict)).not.toMatch(/Год постройки|Новостройка|Вторичный фонд/);
    });

    it('never derives is_new_building for houses', async () => {
      const { service, predict } = setup({ year_built: recentYear });
      const r = await service.estimate(house());
      expect(r.derived_fields).toEqual(['year_built']);
      expect(sentText(predict)).not.toMatch(/Новостройка|Вторичный фонд/);
    });
  });
});
