import type { BuildingDataSource, GeoLookupResponse, LatLon, NearbyPlace, RoadClass } from '@contract';
import { distance, fmtDec } from '../format';
import { optionLabel, tr } from '../i18n';
import { PLACE_LAYERS, type PlaceKind, ROAD_STYLE } from './MapFilters';

const SOURCE_NAME: Record<BuildingDataSource, string> = {
  age_tashkent: 'Age Tashkent',
  osm: 'OpenStreetMap',
};

/** Singular names of the place kinds, shown above the place name. */
const KIND_NAME: Record<PlaceKind, [ru: string, en: string]> = {
  metro: ['Метро', 'Metro'],
  school: ['Школа', 'School'],
  mall: ['ТЦ', 'Mall'],
  market: ['Рынок', 'Market'],
  hospital: ['Больница', 'Hospital'],
};

const ROAD_CLASS_NAME: Record<RoadClass, [ru: string, en: string]> = {
  motorway: ['Автомагистраль', 'Motorway'],
  trunk: ['Магистраль', 'Trunk road'],
  primary: ['Основная дорога', 'Primary road'],
  secondary: ['Второстепенная дорога', 'Secondary road'],
};

/** 1 этаж, 2 этажа, 5 этажей / 1 floor, 5 floors. */
function floorsText(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const ru = m10 === 1 && m100 !== 11 ? 'этаж' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'этажа' : 'этажей';
  return tr(`${n} ${ru}`, `${n} ${n === 1 ? 'floor' : 'floors'}`);
}

interface NearbyItem {
  key: string;
  kind: string;
  name: string;
  distance_m: number;
  color: string;
}

function nearbyItems(g: GeoLookupResponse): NearbyItem[] {
  const places: [PlaceKind, NearbyPlace | null | undefined][] = [
    ['metro', g.nearest_metro],
    ['school', g.nearest_school],
    ['mall', g.nearest_mall],
    ['market', g.nearest_market],
    ['hospital', g.nearest_hospital],
  ];
  const items: NearbyItem[] = places
    .filter((p): p is [PlaceKind, NearbyPlace] => !!p[1])
    .map(([k, p]) => ({
      key: k,
      kind: tr(...KIND_NAME[k]),
      name: p.name,
      distance_m: p.distance_m,
      color: PLACE_LAYERS[k].color,
    }));
  const r = g.nearest_major_road;
  if (r) {
    const cls = ROAD_CLASS_NAME[r.road_class] ?? ['Крупная дорога', 'Major road'];
    items.push({
      key: 'road',
      kind: tr(...cls),
      name: r.name ?? tr('без названия', 'unnamed'),
      distance_m: r.distance_m,
      color: ROAD_STYLE[r.road_class]?.color ?? '#868e96',
    });
  }
  return items;
}

interface Props {
  point: LatLon | null;
  geo: GeoLookupResponse | null;
  geoError: { text: string } | null;
}

/** Card at the bottom of the map: what the app knows about the picked point. */
export function LocationCard({ point, geo, geoError }: Props) {
  if (!point) {
    return (
      <div className="geo-card geo-card-empty">
        <PinIcon />
        <span>
          {tr(
            'Нажмите на карту или найдите адрес, чтобы отметить жильё',
            'Click the map or search for an address to mark the property',
          )}
        </span>
      </div>
    );
  }
  if (geoError) {
    return (
      <div className="geo-card geo-card-empty" role="alert">
        <span className="error">{geoError.text}</span>
      </div>
    );
  }
  if (!geo) {
    return (
      <div className="geo-card geo-card-empty" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <span className="muted">{tr('Определяем адрес…', 'Looking up the address…')}</span>
      </div>
    );
  }

  const b = geo.building;
  const items = nearbyItems(geo);

  return (
    <section className="geo-card" aria-live="polite" aria-label={tr('Выбранное место', 'Selected place')}>
      <div className="geo-head">
        <PinIcon />
        <div className="geo-title">
          <div className="geo-address" title={geo.address ?? undefined}>
            {geo.address ?? tr('Адрес не найден', 'Address not found')}
          </div>
          <ul className="geo-facts">
            {geo.district && <li>{optionLabel('districts', geo.district.code, geo.district.name)}</li>}
            <li>
              {tr(
                `${fmtDec(geo.distance_to_center_km)} км до центра`,
                `${fmtDec(geo.distance_to_center_km)} km to the center`,
              )}
            </li>
            {b?.year_built != null && (
              <li
                title={
                  b.year_source
                    ? tr(`Источник: ${SOURCE_NAME[b.year_source]}`, `Source: ${SOURCE_NAME[b.year_source]}`)
                    : undefined
                }
              >
                {tr(`дом ${b.year_built} г.`, `built ${b.year_built}`)}
              </li>
            )}
            {b?.floors_total != null && <li>{floorsText(b.floors_total)}</li>}
          </ul>
        </div>
      </div>

      {items.length > 0 && (
        <ul className="geo-nearby" aria-label={tr('Рядом', 'Nearby')}>
          {items.map((it) => (
            <li key={it.key} title={`${it.kind}: ${it.name} — ${distance(it.distance_m)}`}>
              <span className="nearby-dot" style={{ background: it.color }} aria-hidden="true" />
              <span className="nearby-text">
                <span className="nearby-kind">{it.kind}</span>
                <span className="nearby-name">{it.name}</span>
              </span>
              <span className="nearby-dist">{distance(it.distance_m)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PinIcon() {
  return (
    <svg className="geo-pin" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z"
      />
    </svg>
  );
}
