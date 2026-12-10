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
  const predict = jest.fn(async (_f: ModelFeatures) => PREDICTION);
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

/** Exactly the ModelFeatures keys (shared/contract.ts). Website-only data must never reach the ML service. */
const MODEL_FEATURE_KEYS = [
  'balcony',
  'bathroom_type',
  'bathrooms_count',
  'building_type',
  'dist_center_km',
  'dist_metro_m',
  'district',
  'floor',
  'floors_total',
  'furnishing',
  'has_elevator',
  'has_parking',
  'is_new_building',
  'kitchen_area',
  'land_area',
  'lat',
  'layout',
  'living_area',
  'lon',
  'property_type',
  'renovation',
  'rooms',
  'total_area',
  'year_built',
];

describe('EstimateService', () => {
  it('sends the ML service exactly the ModelFeatures keys, nothing from the website-only geo data', async () => {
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

    it('returns 422 for a point outside Tashkent', async () => {
      const { service } = setup({}, () => null);
      await expect(service.estimate(apartment())).rejects.toThrow(UnprocessableEntityException);
    });
  });

  describe('features sent to the ML service', () => {
    it('nulls apartment-only fields for houses and keeps land_area', async () => {
      const { service, predict } = setup();
      await service.estimate(
        house({
          floor: 2,
          layout: 'separate',
          balcony: 'loggia',
          is_new_building: true,
          has_elevator: true,
          land_area: 6,
        }),
      );
      const f = predict.mock.calls[0][0];
      expect(f).toMatchObject({
        property_type: 'house',
        floor: null,
        layout: null,
        balcony: null,
        is_new_building: null,
        has_elevator: null,
        land_area: 6,
      });
    });

    it('nulls land_area for apartments', async () => {
      const { service, predict } = setup();
      await service.estimate(apartment({ land_area: 6, layout: 'euro_2', has_elevator: true }));
      const f = predict.mock.calls[0][0];
      expect(f).toMatchObject({ land_area: null, layout: 'euro_2', floor: 4, has_elevator: true });
    });

    it('adds geo features computed by the backend', async () => {
      const { service, predict } = setup();
      await service.estimate(apartment());
      expect(predict.mock.calls[0][0]).toMatchObject({
        lat: 41.3668,
        lon: 69.2923,
        district: 'yunusabad',
        dist_metro_m: 781,
        dist_center_km: 5.51,
      });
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
      expect(predict.mock.calls[0][0]).toMatchObject({ year_built: recentYear, is_new_building: true });
      expect(r.location.building.year_built).toBe(recentYear);
    });

    it('prefers the Age Tashkent year over OSM', async () => {
      const { service, predict } = setup({ year_built: recentYear, floors_total: 5 }, null, { year: 1962, floors: 4 });
      const r = await service.estimate(apartment());
      expect(r.derived_fields).toEqual(['year_built', 'is_new_building']);
      expect(predict.mock.calls[0][0]).toMatchObject({ year_built: 1962, is_new_building: false });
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
      expect(predict.mock.calls[0][0].is_new_building).toBe(false);
    });

    it('keeps user-provided values and derives nothing', async () => {
      const { service, predict } = setup({ year_built: recentYear });
      const r = await service.estimate(apartment({ year_built: 1990, is_new_building: false }));
      expect(r.derived_fields).toEqual([]);
      expect(predict.mock.calls[0][0]).toMatchObject({ year_built: 1990, is_new_building: false });
      expect(r.location.building).toMatchObject({ year_built: 1990, year_source: null });
    });

    it('derives nothing when the year is unknown', async () => {
      const { service, predict } = setup();
      const r = await service.estimate(apartment());
      expect(r.derived_fields).toEqual([]);
      expect(predict.mock.calls[0][0]).toMatchObject({ year_built: null, is_new_building: null });
    });

    it('never derives is_new_building for houses', async () => {
      const { service, predict } = setup({ year_built: recentYear });
      const r = await service.estimate(house());
      expect(r.derived_fields).toEqual(['year_built']);
      expect(predict.mock.calls[0][0].is_new_building).toBeNull();
    });
  });
});
