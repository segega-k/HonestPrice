import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EstimateRequest, LocationInfo } from '../../../shared/contract';
import { type ListingFacts, METRO_WALKING_M, MODEL_TEXT_FLAGS, listingText, modelFlags } from './listing-text';

const LOCATION: LocationInfo = {
  lat: 41.36,
  lon: 69.29,
  address: null,
  district: { code: 'yunusabad', name: 'Юнусабадский район' },
  nearest_metro: { name: 'Минор', distance_m: 392, lat: 0, lon: 0 },
  nearest_school: { name: 'Школа № 9', distance_m: 169, lat: 0, lon: 0 },
  nearest_mall: { name: 'Торговый центр', distance_m: 1640, lat: 0, lon: 0 },
  nearest_market: { name: 'Алайский базар', distance_m: 1500, lat: 0, lon: 0 },
  nearest_hospital: { name: 'Клиника Lor Medical Service', distance_m: 88, lat: 0, lon: 0 },
  nearest_major_road: { name: 'Осиё улица', road_class: 'secondary', distance_m: 110 },
  distance_to_center_km: 2.04,
  building: { year_built: 2012, floors_total: 4, year_source: 'age_tashkent' },
};

const request = (over: Partial<EstimateRequest> = {}): EstimateRequest => ({
  location: { lat: 41.36, lon: 69.29 },
  property_type: 'apartment',
  rooms: 2,
  total_area: 65,
  floor: 3,
  floors_total: 4,
  ...over,
});

const facts = (over: Partial<EstimateRequest> = {}, rest: Partial<ListingFacts> = {}): ListingFacts => ({
  request: request(over),
  yearBuilt: null,
  isNewBuilding: null,
  location: LOCATION,
  ...rest,
});

describe('listing text for the model', () => {
  it("uses exactly the model's keyword patterns (TEXT_FLAGS in ml/train.py)", () => {
    const train = readFileSync(join(__dirname, '../../../ml/train.py'), 'utf-8');
    const block = train.slice(train.indexOf('TEXT_FLAGS = {'), train.indexOf('}', train.indexOf('TEXT_FLAGS = {')));
    const flags = Object.fromEntries([...block.matchAll(/"(\w+)":\s*r"([^"]+)"/g)].map((m) => [m[1], m[2]]));
    expect(Object.keys(flags).length).toBe(8);
    expect(Object.fromEntries(Object.entries(MODEL_TEXT_FLAGS).map(([k, re]) => [k, re.source]))).toEqual(flags);
  });

  it('writes every form answer the model has no column for', () => {
    const text = listingText(
      facts(
        {
          renovation: 'euro',
          furnishing: 'full',
          building_type: 'brick',
          has_elevator: true,
          has_parking: true,
          layout: 'euro_2',
          living_area: 40,
          kitchen_area: 12,
          bathroom_type: 'separate',
          bathrooms_count: 2,
          balcony: 'loggia',
        },
        { yearBuilt: 2012, isNewBuilding: true },
      ),
    );
    for (const part of [
      'Евроремонт.',
      'Полностью с мебелью.',
      'Новостройка.',
      'Кирпичный дом.',
      'Год постройки: 2012.',
      'Есть лифт.',
      'Есть парковка.',
      'Планировка: евродвушка.',
      'Жилая площадь 40 м², кухня 12 м².',
      'Санузел раздельный, санузлов: 2.',
      'Есть лоджия.',
    ]) {
      expect(text).toContain(part);
    }
    expect(modelFlags(text).sort()).toEqual(['furnished', 'metro', 'new_building', 'parking', 'renovated']);
  });

  it('writes every distance the backend knows', () => {
    const text = listingText(facts());
    expect(text).toContain(
      'Рядом: метро «Минор» — 390 м; школа «Школа № 9» — 170 м; торговый центр «Торговый центр» — 1,6 км; ' +
        'базар «Алайский базар» — 1,5 км; больница «Клиника Lor Medical Service» — 90 м; ' +
        'крупная дорога «Осиё улица» — 110 м; до центра города — 2,0 км.',
    );
  });

  it('negative answers do not switch the positive flags on', () => {
    const text = listingText(
      facts({ furnishing: 'none', has_parking: false, has_elevator: false, balcony: 'none' }, { isNewBuilding: false }),
    );
    expect(text).toContain('Квартира не меблирована.');
    expect(text).toContain('Машиноместа нет.');
    expect(text).toContain('Вторичный фонд.');
    const flags = modelFlags(text);
    expect(flags).not.toContain('furnished');
    expect(flags).not.toContain('parking');
    expect(flags).not.toContain('new_building');
  });

  it('«без ремонта» sets the no-repair flag, as in sellers’ listings', () => {
    expect(modelFlags(listingText(facts({ renovation: 'needs_repair' })))).toContain('no_repair');
  });

  it('calls a far station «станция», so the metro flag means walking distance', () => {
    const far = { ...LOCATION, nearest_metro: { name: 'Минор', distance_m: METRO_WALKING_M + 500, lat: 0, lon: 0 } };
    const text = listingText(facts({}, { location: far }));
    expect(text).toContain('станция «Минор» — 2,0 км');
    expect(modelFlags(text)).not.toContain('metro');
  });

  it('leaves out a place name that contains one of the model keywords', () => {
    const loc = { ...LOCATION, nearest_school: { name: 'Школа робототехники', distance_m: 300, lat: 0, lon: 0 } };
    const text = listingText(facts({}, { location: loc }));
    expect(text).toContain('школа — 300 м');
    expect(modelFlags(text)).not.toContain('furnished');
  });

  it('skips apartment-only answers for a house', () => {
    const text = listingText(
      facts(
        { property_type: 'house', floor: null, has_elevator: true, balcony: 'balcony', layout: 'studio', furnishing: 'none' },
        { isNewBuilding: true },
      ),
    );
    expect(text).not.toMatch(/лифт|балкон|Планировка|Новостройка/i);
    expect(text).toContain('Дом не меблирован.');
  });

  it('writes «первая линия» for a house only, and its negative does not switch the flag on', () => {
    const yes = listingText(facts({ property_type: 'house', floor: null, is_first_line: true }));
    expect(yes).toContain('Первая линия.');
    expect(modelFlags(yes)).toContain('first_line');
    const no = listingText(facts({ property_type: 'house', floor: null, is_first_line: false }));
    expect(no).toContain('Не на первой линии.');
    expect(modelFlags(no)).not.toContain('first_line');
    expect(listingText(facts({ is_first_line: true }))).not.toMatch(/линия|линии/);
  });

  it("keeps the user's own text first", () => {
    expect(listingText(facts({ description: 'Срочно! Вид на горы.' })).startsWith('Срочно! Вид на горы.\n')).toBe(true);
  });
});

describe('listing text for model v2 (ml/v2/features.py TEXT_FLAGS_V2)', () => {
  /** TEXT_FLAGS_V2 from the Python source: "key": r"..." r"..." (implicit concatenation). */
  const v2Flags = (): Record<string, RegExp> => {
    const src = readFileSync(join(__dirname, '../../../ml/v2/features.py'), 'utf-8');
    const start = src.indexOf('TEXT_FLAGS_V2 = {');
    const block = src.slice(start, src.indexOf('\n}', start));
    const flags: Record<string, RegExp> = {};
    for (const m of block.matchAll(/"(\w+)":\s*((?:r"[^"]*"\s*)+)/g)) {
      const pattern = [...m[2].matchAll(/r"([^"]*)"/g)].map((p) => p[1]).join('');
      // Python's \w matches any Unicode letter, JavaScript's only ASCII: use the Unicode class
      flags[m[1]] = new RegExp(pattern.replace(/\\w/g, '[\\p{L}\\p{N}_]'), 'u');
    }
    return flags;
  };
  const flagsV2 = (text: string) =>
    Object.entries(v2Flags())
      .filter(([, re]) => re.test(text.toLowerCase()))
      .map(([k]) => k);

  it('reads the seven v2 flags (no «urgent»)', () => {
    expect(Object.keys(v2Flags()).sort()).toEqual(
      ['first_line', 'furnished', 'metro', 'new_building', 'no_repair', 'parking', 'renovated'].sort(),
    );
  });

  it('positive answers switch the v2 flags on', () => {
    const text = listingText(
      facts({ renovation: 'cosmetic', furnishing: 'partial', has_parking: true }, { isNewBuilding: true }),
    );
    expect(flagsV2(text).sort()).toEqual(['furnished', 'metro', 'new_building', 'parking', 'renovated']);
  });

  it('negative answers do not, and «без ремонта» is not counted as a renovation', () => {
    const text = listingText(
      facts(
        { renovation: 'needs_repair', furnishing: 'none', has_parking: false, has_elevator: false },
        { isNewBuilding: false },
      ),
    );
    expect(flagsV2(text).sort()).toEqual(['metro', 'no_repair']);
    const house = listingText(
      facts({ property_type: 'house', floor: null, is_first_line: false, furnishing: 'none' }, { isNewBuilding: null }),
    );
    expect(flagsV2(house)).not.toContain('first_line');
    expect(flagsV2(house)).not.toContain('new_building');
  });
});
