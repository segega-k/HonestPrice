import { BUILDINGS_TILE_ZOOM, type RoadClass } from '@contract';
import { useId } from 'react';
import { tr } from '../i18n';
import { AGE_LEGEND } from './BuildingYearsLayer';

// ───── layer / mode definitions (shared by the map and the location card) ─────

export type PlaceKind = 'metro' | 'school' | 'mall' | 'market' | 'hospital';
export const PLACE_KINDS: PlaceKind[] = ['metro', 'school', 'mall', 'market', 'hospital'];

export const PLACE_LAYERS: Record<PlaceKind, { label: string; labelEn: string; color: string }> = {
  metro: { label: 'Метро', labelEn: 'Metro', color: '#d6336c' },
  school: { label: 'Школы', labelEn: 'Schools', color: '#2f9e44' },
  mall: { label: 'Торговые центры', labelEn: 'Shopping malls', color: '#7048e8' },
  market: { label: 'Рынки', labelEn: 'Markets', color: '#e8590c' },
  hospital: { label: 'Больницы', labelEn: 'Hospitals', color: '#1c7ed6' },
};

export type MapMode = 'default' | 'roads' | 'years';
const MAP_MODES: { value: MapMode; label: string; labelEn: string }[] = [
  { value: 'default', label: 'Обычная', labelEn: 'Standard' },
  { value: 'roads', label: 'Дороги', labelEn: 'Roads' },
  { value: 'years', label: 'Годы постройки', labelEn: 'Building years' },
];

/** Road styles of the «Дороги» mode, by OSM class (motorway/trunk thickest). */
export const ROAD_STYLE: Record<RoadClass, { color: string; weight: number }> = {
  motorway: { color: '#b02a0c', weight: 5 },
  trunk: { color: '#d9480f', weight: 4.5 },
  primary: { color: '#f08c00', weight: 3 },
  secondary: { color: '#fab005', weight: 2 },
};
const ROAD_LEGEND: { label: string; labelEn: string; cls: RoadClass }[] = [
  { label: 'Магистраль', labelEn: 'Trunk', cls: 'trunk' },
  { label: 'Основная', labelEn: 'Primary', cls: 'primary' },
  { label: 'Второстепенная', labelEn: 'Secondary', cls: 'secondary' },
];

/** Legend label of an Age Tashkent period in the current language. */
const ageLabel = (l: string) => (l === 'нет данных' ? tr(l, 'no data') : l.startsWith('до ') ? tr(l, `before ${l.slice(3)}`) : l);

// ───── remembered choices ─────

export interface MapPrefs {
  layers: Record<PlaceKind, boolean>;
  mode: MapMode;
  /** Panel collapsed (null = not chosen yet: collapsed on narrow screens). */
  collapsed: boolean | null;
}

const STORAGE_KEY = 'honestprice.map.prefs';
const OLD_YEARS_KEY = 'honestprice.map.buildingYears'; // the former «Годы постройки» toggle

export function loadPrefs(): MapPrefs {
  const prefs: MapPrefs = { layers: { metro: true, school: false, mall: false, market: false, hospital: false }, mode: 'default', collapsed: null };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<MapPrefs> | null;
    if (raw && typeof raw === 'object') {
      for (const k of PLACE_KINDS) if (typeof raw.layers?.[k] === 'boolean') prefs.layers[k] = raw.layers[k];
      if (MAP_MODES.some((m) => m.value === raw.mode)) prefs.mode = raw.mode!;
      if (typeof raw.collapsed === 'boolean') prefs.collapsed = raw.collapsed;
    } else if (localStorage.getItem(OLD_YEARS_KEY) === '1') {
      prefs.mode = 'years';
    }
  } catch {
    // broken JSON / no storage: defaults
  }
  return prefs;
}

export function savePrefs(p: MapPrefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // private mode etc.: the choice just isn't remembered
  }
}

const isNarrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches;

// ───── panel ─────

interface Props {
  prefs: MapPrefs;
  onChange: (p: MapPrefs) => void;
  zoom: number;
}

/** «Слои карты» panel: independent point layers + one of three exclusive map modes. */
export function MapFilters({ prefs, onChange, zoom }: Props) {
  const uid = useId();
  const collapsed = prefs.collapsed ?? isNarrow();

  return (
    <div className={collapsed ? 'map-filters collapsed' : 'map-filters'}>
      <button
        type="button"
        className="map-filters-head"
        aria-expanded={!collapsed}
        aria-controls={`${uid}-body`}
        onClick={() => onChange({ ...prefs, collapsed: !collapsed })}
      >
        <span>{tr('Слои карты', 'Map layers')}</span>
        <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
      </button>

      {!collapsed && (
        <div id={`${uid}-body`} className="map-filters-body">
          <fieldset>
            <legend>{tr('Объекты', 'Places')}</legend>
            {PLACE_KINDS.map((k) => (
              <label key={k} className="map-check">
                <input
                  type="checkbox"
                  checked={prefs.layers[k]}
                  onChange={(e) => onChange({ ...prefs, layers: { ...prefs.layers, [k]: e.target.checked } })}
                />
                <span className="dot" style={{ background: PLACE_LAYERS[k].color }} aria-hidden="true" />
                {tr(PLACE_LAYERS[k].label, PLACE_LAYERS[k].labelEn)}
              </label>
            ))}
          </fieldset>

          <fieldset>
            <legend>{tr('Карта', 'Map')}</legend>
            {MAP_MODES.map((m) => (
              <label key={m.value} className="map-check">
                <input
                  type="radio"
                  name={`${uid}-mode`}
                  value={m.value}
                  checked={prefs.mode === m.value}
                  onChange={() => onChange({ ...prefs, mode: m.value })}
                />
                {tr(m.label, m.labelEn)}
              </label>
            ))}
          </fieldset>

          {prefs.mode === 'roads' && (
            <div className="map-legend">
              <ul aria-label={tr('Дороги по классу', 'Roads by class')}>
                {ROAD_LEGEND.map((r) => (
                  <li key={r.cls}>
                    <span
                      className="road-swatch"
                      style={{ background: ROAD_STYLE[r.cls].color, height: ROAD_STYLE[r.cls].weight }}
                      aria-hidden="true"
                    />
                    {tr(r.label, r.labelEn)}
                  </li>
                ))}
              </ul>
              <p className="map-legend-hint">
                {tr(
                  'Дорожная сеть по классу дорог (OpenStreetMap), не пробки в реальном времени',
                  'Road network by road class (OpenStreetMap), not live traffic',
                )}
              </p>
            </div>
          )}

          {prefs.mode === 'years' && (
            <div className="map-legend">
              {zoom < BUILDINGS_TILE_ZOOM && (
                <p className="map-legend-hint">
                  {tr('Приблизьте карту, чтобы увидеть год на каждом доме', 'Zoom in to see the year on each building')}
                </p>
              )}
              <ul className="two-cols" aria-label={tr('Годы постройки: цвета периодов', 'Building years: period colors')}>
                {AGE_LEGEND.map((l) => (
                  <li key={l.label}>
                    <span className="swatch" style={{ background: l.color }} aria-hidden="true" />
                    {ageLabel(l.label)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
