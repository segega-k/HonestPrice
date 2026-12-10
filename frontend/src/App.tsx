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
import { HOSPITAL_NAME, type MapFocus, MapPicker } from './components/MapPicker';
import { ResultPanel } from './components/ResultPanel';
import { distance, fmtDec } from './format';
import { type Lang, LANGS, LangContext, optionLabel, registerRussianLabels, setLang as applyLang, getLang, tr } from './i18n';
import { blockReason, validate } from './validation';

/** Form fields that are prefilled from the building under the map point. */
const AUTO_FIELDS = ['year_built', 'floors_total'] as const;
type AutoField = (typeof AUTO_FIELDS)[number];
/** Per field: where the current value came from, if it was filled automatically (absent = typed by the user / empty). */
type AutoFilled = Partial<Record<AutoField, BuildingDataSource>>;

/** Hint under a field the app filled in itself (the user can still edit it). */
const autoHint = () => tr('Определено автоматически', 'Detected automatically');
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

const ROAD_CLASS_TEXT: Record<RoadClass, [ru: string, en: string]> = {
  motorway: ['автомагистраль', 'motorway'],
  trunk: ['магистраль', 'trunk road'],
  primary: ['основная дорога', 'primary road'],
  secondary: ['второстепенная дорога', 'secondary road'],
};

/** «м. Чиланзар — 450 м · школа «№ 64» — 300 м · ТЦ «Next» — 1,2 км · Чорсу базар — 800 м · магистраль «ул. Бунёдкор» — 120 м». */
function nearbyText(g: GeoLookupResponse): string {
  const parts: string[] = [];
  const m = g.nearest_metro;
  if (m) parts.push(`${tr('м.', 'metro')} ${m.name} — ${distance(m.distance_m)}`);
  const s = g.nearest_school;
  if (s)
    parts.push(
      `${/школ|лице|гимнази|school/i.test(s.name) ? s.name : tr(`школа «${s.name}»`, `school “${s.name}”`)} — ${distance(s.distance_m)}`,
    );
  const t = g.nearest_mall;
  if (t)
    parts.push(
      `${/тц|трц|торгов|mall|молл/i.test(t.name) ? t.name : tr(`ТЦ «${t.name}»`, `mall “${t.name}”`)} — ${distance(t.distance_m)}`,
    );
  const b = g.nearest_market;
  if (b)
    parts.push(
      `${/рын|базар|bozor|bazaar|market/i.test(b.name) ? b.name : tr(`рынок «${b.name}»`, `market “${b.name}”`)} — ${distance(b.distance_m)}`,
    );
  const h = g.nearest_hospital;
  if (h)
    parts.push(
      `${HOSPITAL_NAME.test(h.name) ? h.name : tr(`больница «${h.name}»`, `hospital “${h.name}”`)} — ${distance(h.distance_m)}`,
    );
  const r = g.nearest_major_road;
  if (r) {
    const cls = ROAD_CLASS_TEXT[r.road_class] ?? ['крупная дорога', 'major road'];
    const q = (n: string) => tr(` «${n}»`, ` “${n}”`);
    parts.push(`${tr(cls[0], cls[1])}${r.name ? q(r.name) : ''} — ${distance(r.distance_m)}`);
  }
  return parts.join(' · ');
}

/** Identity of the inputs an estimate was made for (to detect an outdated result). */
const snapshot = (form: FormState, point: LatLon | null) => JSON.stringify([form, point]);

export function App() {
  const [lang, setLangState] = useState<Lang>(getLang);
  const changeLang = (l: Lang) => {
    applyLang(l);
    setLangState(l);
  };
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
      if (src) h[k] = autoHint();
    }
    return h;
    // lang: the hint text depends on it
  }, [auto, lang]);
  const [result, setResult] = useState<{ data: EstimateResponse; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadOptions = useCallback(() => {
    setOptionsError(null);
    api
      .options()
      .then((o) => {
        registerRussianLabels(o as unknown as Record<string, unknown>);
        setOptions(o);
      })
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

  // lang: the error messages depend on it
  const errors = useMemo(() => validate(form, options), [form, options, lang]);
  const formReason = blockReason(form, errors);
  const disabledReason = !point
    ? tr('Отметьте жильё на карте или найдите адрес', 'Mark the property on the map or search for an address')
    : geoError?.outside
      ? tr('Выберите точку в пределах Ташкента', 'Pick a point within Tashkent')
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
    <LangContext.Provider value={lang}>
    <div className="layout">
      <div className="left">
        <AddressSearch onPick={onSearchPick} />
        <MapPicker value={point} onChange={setPoint} geo={geo} focus={focus} />
        <div className="geo-card" aria-live="polite">
          {!point && (
            <span className="muted">
              {tr('Нажмите на карту или найдите адрес, чтобы отметить жильё', 'Click the map or search for an address to mark the property')}
            </span>
          )}
          {point && !geo && !geoError && (
            <span className="muted">
              <span className="spinner" aria-hidden="true" /> {tr('Определяем адрес…', 'Looking up the address…')}
            </span>
          )}
          {geoError && <span className="error">{geoError.text}</span>}
          {geo && (
            <>
              <div>
                <b>{geo.address ?? tr('Адрес не найден', 'Address not found')}</b>
              </div>
              <div className="muted">
                {geo.district && optionLabel('districts', geo.district.code, geo.district.name)}
                {geo.district && ' · '}
                {tr(
                  `до центра ${fmtDec(geo.distance_to_center_km)} км`,
                  `${fmtDec(geo.distance_to_center_km)} km to the center`,
                )}
              </div>
              {nearbyText(geo) && <div className="muted geo-nearby">{nearbyText(geo)}</div>}
              {(geo.building?.year_built != null || geo.building?.floors_total != null) && (
                <div className="muted geo-building">
                  {geo.building.year_built != null && (
                    <>
                      {tr('Год постройки', 'Year built')}: <b className="geo-year">{geo.building.year_built}</b>
                      {geo.building.year_source && ` (${SOURCE_NAME[geo.building.year_source]})`}
                    </>
                  )}
                  {geo.building.year_built != null && geo.building.floors_total != null && ' · '}
                  {geo.building.floors_total != null &&
                    `${tr('этажей в доме', 'floors')}: ${geo.building.floors_total}`}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <main className="right">
        <header>
          <h1>HonestPrice</h1>
          <p className="muted">
            {tr('Честная рыночная цена квартиры или дома в Ташкенте', 'Fair market price of an apartment or house in Tashkent')}
          </p>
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
              {tr('Повторить', 'Retry')}
            </button>
          </div>
        ) : (
          <p className="muted">
            <span className="spinner" aria-hidden="true" /> {tr('Загрузка…', 'Loading…')}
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
        <footer className="lang-switch">
          <div className="segmented small" role="radiogroup" aria-label={tr('Язык интерфейса', 'Interface language')}>
            {LANGS.map((l) => (
              <button
                type="button"
                key={l.value}
                role="radio"
                lang={l.value}
                aria-checked={lang === l.value}
                className={lang === l.value ? 'on' : ''}
                onClick={() => changeLang(l.value)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </footer>
      </main>
    </div>
    </LangContext.Provider>
  );
}
