import { BUILDINGS_TILE_ZOOM, type RoadClass } from '@contract';
import { useId } from 'react';
import { AGE_LEGEND } from './BuildingYearsLayer';

// ───── layer / mode definitions (shared by the map and the location card) ─────

export type PlaceKind = 'metro' | 'school' | 'mall' | 'market';
export const PLACE_KINDS: PlaceKind[] = ['metro', 'school', 'mall', 'market'];

export const PLACE_LAYERS: Record<PlaceKind, { label: string; color: string }> = {
  metro: { label: 'Метро', color: '#d6336c' },
  school: { label: 'Школы', color: '#2f9e44' },
  mall: { label: 'Торговые центры', color: '#7048e8' },
  market: { label: 'Рынки', color: '#e8590c' },
};

export type MapMode = 'default' | 'roads' | 'years';
const MAP_MODES: { value: MapMode; label: string }[] = [
  { value: 'default', label: 'Обычная' },
  { value: 'roads', label: 'Дороги' },
  { value: 'years', label: 'Годы постройки' },
];

/** Road styles of the «Дороги» mode, by OSM class (motorway/trunk thickest). */
export const ROAD_STYLE: Record<RoadClass, { color: string; weight: number }> = {
  motorway: { color: '#b02a0c', weight: 5 },
  trunk: { color: '#d9480f', weight: 4.5 },
  primary: { color: '#f08c00', weight: 3 },
  secondary: { color: '#fab005', weight: 2 },
};
const ROAD_LEGEND: { label: string; cls: RoadClass }[] = [
  { label: 'Магистраль', cls: 'trunk' },
  { label: 'Основная', cls: 'primary' },
  { label: 'Второстепенная', cls: 'secondary' },
];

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
  const prefs: MapPrefs = { layers: { metro: true, school: false, mall: false, market: false }, mode: 'default', collapsed: null };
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
        <span>Слои карты</span>
        <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
      </button>

      {!collapsed && (
        <div id={`${uid}-body`} className="map-filters-body">
          <fieldset>
            <legend>Объекты</legend>
            {PLACE_KINDS.map((k) => (
              <label key={k} className="map-check">
                <input
                  type="checkbox"
                  checked={prefs.layers[k]}
                  onChange={(e) => onChange({ ...prefs, layers: { ...prefs.layers, [k]: e.target.checked } })}
                />
                <span className="dot" style={{ background: PLACE_LAYERS[k].color }} aria-hidden="true" />
                {PLACE_LAYERS[k].label}
              </label>
            ))}
          </fieldset>

          <fieldset>
            <legend>Карта</legend>
            {MAP_MODES.map((m) => (
              <label key={m.value} className="map-check">
                <input
                  type="radio"
                  name={`${uid}-mode`}
                  value={m.value}
                  checked={prefs.mode === m.value}
                  onChange={() => onChange({ ...prefs, mode: m.value })}
                />
                {m.label}
              </label>
            ))}
          </fieldset>

          {prefs.mode === 'roads' && (
            <div className="map-legend">
              <ul aria-label="Дороги по классу">
                {ROAD_LEGEND.map((r) => (
                  <li key={r.cls}>
                    <span
                      className="road-swatch"
                      style={{ background: ROAD_STYLE[r.cls].color, height: ROAD_STYLE[r.cls].weight }}
                      aria-hidden="true"
                    />
                    {r.label}
                  </li>
                ))}
              </ul>
              <p className="map-legend-hint">Дорожная сеть по классу дорог (OpenStreetMap), не пробки в реальном времени</p>
            </div>
          )}

          {prefs.mode === 'years' && (
            <div className="map-legend">
              {zoom < BUILDINGS_TILE_ZOOM && (
                <p className="map-legend-hint">Приблизьте карту, чтобы увидеть год на каждом доме</p>
              )}
              <ul className="two-cols" aria-label="Годы постройки: цвета периодов">
                {AGE_LEGEND.map((l) => (
                  <li key={l.label}>
                    <span className="swatch" style={{ background: l.color }} aria-hidden="true" />
                    {l.label}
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
