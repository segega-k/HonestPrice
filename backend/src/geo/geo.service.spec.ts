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

  describe('nearest school / mall / market / hospital', () => {
    it.each(['school', 'mall', 'market', 'hospital'] as const)('returns the closest %s by haversine distance', (kind) => {
      const lat = 41.2744;
      const lon = 69.205;
      const p = {
        school: geo.nearestSchool,
        mall: geo.nearestMall,
        market: geo.nearestMarket,
        hospital: geo.nearestHospital,
      }[kind].call(geo, lat, lon);
      expect(p).toEqual({ name: expect.any(String), distance_m: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) });
      const all = geo.poisOf(kind).map((x) => haversineM(lat, lon, x.lat, x.lon));
      expect(p!.distance_m).toBe(Math.round(Math.min(...all)));
    });

    it('returns ~0 m at the place itself', () => {
      const mall = geo.poisOf('mall')[0];
      expect(geo.nearestMall(mall.lat, mall.lon)).toEqual({ ...mall, distance_m: 0 });
    });
  });

  describe('nearestMajorRoad', () => {
    const roads = () => JSON.parse(geo.roadsGeoJsonString());

    it('returns ~0 m for a point on a road vertex', () => {
      const f = roads().features[0];
      const [lon, lat] = f.geometry.coordinates[1];
      const r = geo.nearestMajorRoad(lat, lon)!;
      expect(r.distance_m).toBe(0);
      expect(['trunk', 'primary', 'secondary', 'motorway']).toContain(r.road_class);
    });

    it('finds a road within a few hundred meters in the city center', () => {
      const r = geo.nearestMajorRoad(CITY_CENTER.lat, CITY_CENTER.lon)!;
      expect(r).toEqual({ name: expect.anything(), road_class: expect.any(String), distance_m: expect.any(Number) });
      expect(r.distance_m).toBeLessThan(300);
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

    it('serves schools, malls, markets and hospitals as { name, lat, lon }', () => {
      for (const kind of ['school', 'mall', 'market', 'hospital'] as const) {
        const pois = geo.poisOf(kind);
        expect(pois.length).toBeGreaterThan(10);
        expect(Object.keys(pois[0]).sort()).toEqual(['lat', 'lon', 'name']);
      }
    });

    it('serves the roads layer as a LineString FeatureCollection', () => {
      const fc = JSON.parse(geo.roadsGeoJsonString());
      expect(fc.type).toBe('FeatureCollection');
      expect(fc.features.length).toBeGreaterThan(1000);
      expect(fc.features[0].geometry.type).toBe('LineString');
      expect(Object.keys(fc.features[0].properties).sort()).toEqual(['name', 'road_class']);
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
