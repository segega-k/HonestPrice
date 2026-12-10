import type {
  BuildingDataSource,
  EstimateResponse,
  GeoLookupResponse,
  GeoSearchResult,
  LatLon,
  OptionsResponse,
  RoadClass,
} from '@contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, api, errorMessage, isAbort } from './api';
import { AddressSearch } from './components/AddressSearch';
import { ApartmentForm, EMPTY_FORM, type FormState, toRequest } from './components/ApartmentForm';
import { type MapFocus, MapPicker } from './components/MapPicker';
import { ResultPanel } from './components/ResultPanel';
import { distance } from './format';
import { blockReason, validate } from './validation';

/** Form fields that are prefilled from the building under the map point. */
const AUTO_FIELDS = ['year_built', 'floors_total'] as const;
type AutoField = (typeof AUTO_FIELDS)[number];
/** Per field: where the current value came from, if it was filled automatically (absent = typed by the user / empty). */
type AutoFilled = Partial<Record<AutoField, BuildingDataSource>>;

/** Hint under a field the app filled in itself (the user can still edit it). */
const AUTO_HINT = 'Определено автоматически';
const SOURCE_NAME: Record<BuildingDataSource, string> = {
  age_tashkent: 'Age Tashkent',
  osm: 'OpenStreetMap',
};

/** Building values from the lookup that are safe to put into the form (within the form's limits), else ''. */
function buildingValues(g: GeoLookupResponse): Record<AutoField, string> {
  const ok = (v: number | null | undefined, min: number, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? String(v) : '';
  const b = g.building;
  return {
    year_built: ok(b?.year_built, 1900, 2030),
    floors_total: ok(b?.floors_total, 1, 60),
  };
}

const ROAD_CLASS_TEXT: Record<RoadClass, string> = {
  motorway: 'автомагистраль',
  trunk: 'магистраль',
  primary: 'основная дорога',
  secondary: 'второстепенная дорога',
};

/** «м. Чиланзар — 450 м · школа «№ 64» — 300 м · ТЦ «Next» — 1,2 км · Чорсу базар — 800 м · магистраль «ул. Бунёдкор» — 120 м». */
function nearbyText(g: GeoLookupResponse): string {
  const parts: string[] = [];
  const m = g.nearest_metro;
  if (m) parts.push(`м. ${m.name} — ${distance(m.distance_m)}`);
  const s = g.nearest_school;
  if (s) parts.push(`${/школ|лице|гимнази/i.test(s.name) ? s.name : `школа «${s.name}»`} — ${distance(s.distance_m)}`);
  const t = g.nearest_mall;
  if (t) parts.push(`${/тц|трц|торгов|mall|молл/i.test(t.name) ? t.name : `ТЦ «${t.name}»`} — ${distance(t.distance_m)}`);
  const b = g.nearest_market;
  if (b) parts.push(`${/рын|базар|bozor|bazaar|market/i.test(b.name) ? b.name : `рынок «${b.name}»`} — ${distance(b.distance_m)}`);
  const r = g.nearest_major_road;
  if (r) {
    const cls = ROAD_CLASS_TEXT[r.road_class] ?? 'крупная дорога';
    parts.push(`${cls}${r.name ? ` «${r.name}»` : ''} — ${distance(r.distance_m)}`);
  }
  return parts.join(' · ');
}

/** Identity of the inputs an estimate was made for (to detect an outdated result). */
const snapshot = (form: FormState, point: LatLon | null) => JSON.stringify([form, point]);

export function App() {
  const [options, setOptions] = useState<OptionsResponse | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [point, setPoint] = useState<LatLon | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [geo, setGeo] = useState<GeoLookupResponse | null>(null);
  const [geoError, setGeoError] = useState<{ text: string; outside: boolean } | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [auto, setAuto] = useState<AutoFilled>({});
  // the lookup callback runs later: read the latest form/auto state through refs
  const formRef = useRef(form);
  formRef.current = form;
  const autoRef = useRef(auto);
  autoRef.current = auto;

  /**
   * Puts the building's year / floors into the form. A value typed by the user is never touched;
   * an auto-filled value is replaced by the new building's one (or cleared if it is unknown there).
   */
  const applyBuilding = useCallback((g: GeoLookupResponse) => {
    const values = buildingValues(g);
    const source: BuildingDataSource = g.building?.year_source ?? 'osm';
    const f = formRef.current;
    const nextForm = { ...f };
    const nextAuto: AutoFilled = { ...autoRef.current };
    for (const k of AUTO_FIELDS) {
      const isAuto = !!nextAuto[k];
      if (!isAuto && f[k].trim() !== '') continue; // manual value
      nextForm[k] = values[k];
      if (values[k]) nextAuto[k] = source;
      else delete nextAuto[k];
    }
    formRef.current = nextForm;
    autoRef.current = nextAuto;
    setForm(nextForm);
    setAuto(nextAuto);
  }, []);

  /** Form edits by the user: an edited auto-filled field becomes manual. */
  const onFormChange = useCallback((next: FormState) => {
    const f = formRef.current;
    const changed = AUTO_FIELDS.filter((k) => next[k] !== f[k] && autoRef.current[k]);
    if (changed.length) {
      setAuto((a) => {
        const n = { ...a };
        changed.forEach((k) => delete n[k]);
        return n;
      });
    }
    formRef.current = next;
    setForm(next);
  }, []);

  const autoHints = useMemo(() => {
    const h: Partial<Record<keyof FormState, string>> = {};
    for (const k of AUTO_FIELDS) {
      const src = auto[k];
      if (src) h[k] = AUTO_HINT;
    }
    return h;
  }, [auto]);
  const [result, setResult] = useState<{ data: EstimateResponse; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadOptions = useCallback(() => {
    setOptionsError(null);
    api
      .options()
      .then(setOptions)
      .catch((e) => setOptionsError(errorMessage(e)));
  }, []);
  useEffect(loadOptions, [loadOptions]);

  // After a click on the map: ask the backend what it knows about this point.
  useEffect(() => {
    if (!point) return;
    const ctrl = new AbortController();
    setGeo(null);
    setGeoError(null);
    api
      .lookup(point.lat, point.lon, ctrl.signal)
      .then((g) => {
        setGeo(g);
        applyBuilding(g);
      })
      .catch((e) => {
        if (isAbort(e)) return;
        const outside = e instanceof ApiRequestError && e.status === 422;
        setGeoError({ text: errorMessage(e), outside });
      });
    return () => ctrl.abort();
  }, [point, applyBuilding]);

  const onSearchPick = useCallback((r: GeoSearchResult) => {
    const p = { lat: r.lat, lon: r.lon };
    setPoint(p);
    setFocus({ ...p });
  }, []);

  const errors = useMemo(() => validate(form, options), [form, options]);
  const formReason = blockReason(form, errors);
  const disabledReason = !point
    ? 'Отметьте жильё на карте или найдите адрес'
    : geoError?.outside
      ? 'Выберите точку в пределах Ташкента'
      : formReason;

  const currentKey = snapshot(form, point);
  const stale = !!result && result.key !== currentKey;

  const submit = async () => {
    if (!point || disabledReason || loading) return;
    const key = currentKey;
    setLoading(true);
    setError(null);
    try {
      const data = await api.estimate(toRequest(form, point));
      setResult({ data, key });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="layout">
      <div className="left">
        <AddressSearch onPick={onSearchPick} />
        <MapPicker value={point} onChange={setPoint} geo={geo} focus={focus} />
        <div className="geo-card" aria-live="polite">
          {!point && <span className="muted">Нажмите на карту или найдите адрес, чтобы отметить жильё</span>}
          {point && !geo && !geoError && (
            <span className="muted">
              <span className="spinner" aria-hidden="true" /> Определяем адрес…
            </span>
          )}
          {geoError && <span className="error">{geoError.text}</span>}
          {geo && (
            <>
              <div>
                <b>{geo.address ?? 'Адрес не найден'}</b>
              </div>
              <div className="muted">
                {geo.district?.name}
                {geo.district && ' · '}
                {`до центра ${geo.distance_to_center_km.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км`}
              </div>
              {nearbyText(geo) && <div className="muted geo-nearby">{nearbyText(geo)}</div>}
              {(geo.building?.year_built != null || geo.building?.floors_total != null) && (
                <div className="muted geo-building">
                  {geo.building.year_built != null && (
                    <>
                      Год постройки: <b className="geo-year">{geo.building.year_built}</b>
                      {geo.building.year_source && ` (${SOURCE_NAME[geo.building.year_source]})`}
                    </>
                  )}
                  {geo.building.year_built != null && geo.building.floors_total != null && ' · '}
                  {geo.building.floors_total != null && `этажей в доме: ${geo.building.floors_total}`}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <main className="right">
        <header>
          <h1>HonestPrice</h1>
          <p className="muted">Честная рыночная цена квартиры или дома в Ташкенте</p>
        </header>
        {options ? (
          <ApartmentForm
            options={options}
            value={form}
            onChange={onFormChange}
            hints={autoHints}
            onSubmit={submit}
            errors={errors}
            disabledReason={disabledReason}
            loading={loading}
          />
        ) : optionsError ? (
          <div className="error-box" role="alert">
            <p>{optionsError}</p>
            <button type="button" className="small-btn" onClick={loadOptions}>
              Повторить
            </button>
          </div>
        ) : (
          <p className="muted">
            <span className="spinner" aria-hidden="true" /> Загрузка…
          </p>
        )}
        {error && (
          <p className="error-box" role="alert">
            {error}
          </p>
        )}
        {result && (
          <ResultPanel
            result={result.data}
            stale={stale}
            loading={loading}
            onRefresh={disabledReason ? undefined : submit}
          />
        )}
      </main>
    </div>
  );
}
