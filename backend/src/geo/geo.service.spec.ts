import { ConfigService } from '@nestjs/config';
import { CITY_CENTER, GeoService, haversineM } from './geo.service';

describe('GeoService', () => {
  const geo = new GeoService(new ConfigService());
  beforeAll(() => geo.onModuleInit());

  describe('district', () => {
    it('finds Chilanzar for the Chilonzor metro station', () => {
      expect(geo.district(41.2744, 69.205)).toEqual({ code: 'chilanzar', name: 'Чиланзарский район' });
    });

    it('finds Yunusabad for the Yunusobod metro station', () => {
      expect(geo.district(41.3668, 69.2923)?.code).toBe('yunusabad');
    });

    it('returns null outside Tashkent', () => {
      expect(geo.district(41.5, 69.6)).toBeNull();
    });
  });

  describe('nearestMetro', () => {
    it('returns the closest station with its coordinates', () => {
      const m = geo.nearestMetro(41.2744, 69.205);
      expect(m).toEqual({ name: 'Чиланзар', distance_m: expect.any(Number), lat: 41.274359, lon: 69.204973 });
      expect(m!.distance_m).toBeLessThan(10);
    });

    it('rounds the distance to whole meters', () => {
      const m = geo.nearestMetro(41.3, 69.3)!;
      expect(Number.isInteger(m.distance_m)).toBe(true);
      expect(m.distance_m).toBe(Math.round(haversineM(41.3, 69.3, m.lat, m.lon)));
    });
  });

  describe('distanceToCenterKm', () => {
    it('is 0 at Amir Temur square', () => {
      expect(geo.distanceToCenterKm(CITY_CENTER.lat, CITY_CENTER.lon)).toBe(0);
    });

    it('is ~111.19 km one degree of latitude north, rounded to 0.01 km', () => {
      expect(geo.distanceToCenterKm(CITY_CENTER.lat + 1, CITY_CENTER.lon)).toBe(111.19);
    });
  });

  describe('map layers', () => {
    it('serves all metro stations with Russian names', () => {
      const stations = geo.metroStations();
      expect(stations).toHaveLength(49);
      expect(stations).toContainEqual({ name: 'Чиланзар', lat: 41.274359, lon: 69.204973 });
    });

    it('serves 13 district polygons with properties reduced to { code, name }', () => {
      const fc = geo.districtsGeoJson();
      expect(fc.type).toBe('FeatureCollection');
      expect(fc.features).toHaveLength(13);
      for (const f of fc.features) {
        expect(Object.keys(f.properties).sort()).toEqual(['code', 'name']);
        expect(f.geometry.type).toBe('MultiPolygon');
      }
      expect(fc.features.find((f) => f.properties.code === 'yunusabad')?.properties.name).toBe('Юнусабадский район');
    });
  });
});
