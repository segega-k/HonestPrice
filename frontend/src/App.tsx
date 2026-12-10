import type {
  BuildingDataSource,
  GeoLookupResponse,
  GeoSearchResult,
  LatLon,
  OptionsResponse,
} from '@contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, api, errorMessage, isAbort } from './api';
import { AddressSearch } from './components/AddressSearch';
import { ApartmentForm, EMPTY_FORM, type FormState, toRequest } from './components/ApartmentForm';
import { LocationCard } from './components/LocationCard';
import { type MapFocus, MapPicker } from './components/MapPicker';
import { HistoryButton, HistoryModal } from './components/History';
import { type ReportState, ReportModal } from './components/ReportModal';
import { type HistoryEntry, addHistory, clearHistory, loadHistory, removeHistory } from './history';
import { type Lang, LANGS, LangContext, registerRussianLabels, setLang as applyLang, getLang, tr } from './i18n';
import { type Theme, getTheme, setTheme as applyTheme } from './theme';
import { blockReason, validate } from './validation';

/** Form fields that are prefilled from the building under the map point. */
const AUTO_FIELDS = ['year_built', 'floors_total'] as const;
type AutoField = (typeof AUTO_FIELDS)[number];
/** Per field: where the current value came from, if it was filled automatically (absent = typed by the user / empty). */
type AutoFilled = Partial<Record<AutoField, BuildingDataSource>>;

/** Hint under a field the app filled in itself (the user can still edit it). */
const autoHint = () => tr('Определено автоматически', 'Detected automatically');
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

export function App() {
  const [lang, setLangState] = useState<Lang>(getLang);
  const changeLang = (l: Lang) => {
    applyLang(l);
    setLangState(l);
  };
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const changeTheme = (t: Theme) => {
    applyTheme(t);
    setThemeState(t);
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
  // the report dialog: loading → ready (animated) or error; null = closed
  const [report, setReport] = useState<ReportState | null>(null);
  const reportOpen = useRef(false);
  reportOpen.current = !!report;
  const loading = report?.status === 'loading';
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [historyOpen, setHistoryOpen] = useState(false);
  // remounts the form (its touched / expanded state) on «Сбросить» and when restoring from the history
  const [formKey, setFormKey] = useState(0);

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

  const submit = async () => {
    if (!point || disabledReason || loading) return;
    const sentForm = form;
    const sentPoint = point;
    setReport({ status: 'loading' });
    try {
      const data = await api.estimate(toRequest(sentForm, sentPoint));
      setHistory(addHistory({ point: sentPoint, address: data.location.address, form: sentForm, result: data }));
      // the user may have closed the dialog meanwhile: the estimate is still in the history
      if (reportOpen.current) setReport({ status: 'ready', data, animate: true });
    } catch (e) {
      if (reportOpen.current) setReport({ status: 'error', message: errorMessage(e) });
    }
  };

  const closeReport = useCallback(() => setReport(null), []);

  /** «Сбросить»: an empty form (the point on the map stays). */
  const resetForm = () => {
    const fresh = { ...EMPTY_FORM, model: formRef.current.model }; // the chosen pricing model stays
    formRef.current = fresh;
    autoRef.current = {};
    setForm(fresh);
    setAuto({});
    setFormKey((k) => k + 1);
  };

  const openFromHistory = (e: HistoryEntry) => {
    setHistoryOpen(false);
    setReport({ status: 'ready', data: e.result, animate: true });
  };

  const restoreFromHistory = (e: HistoryEntry) => {
    setHistoryOpen(false);
    const restored = { ...EMPTY_FORM, ...e.form };
    formRef.current = restored;
    autoRef.current = {};
    setForm(restored);
    setAuto({});
    setFormKey((k) => k + 1);
    setPoint(e.point);
    setFocus({ ...e.point });
  };

  return (
    <LangContext.Provider value={lang}>
    <div className="layout">
      <div className="left">
        <div className="search-row">
          <AddressSearch onPick={onSearchPick} />
          <HistoryButton count={history.length} onClick={() => setHistoryOpen(true)} />
        </div>
        <MapPicker value={point} onChange={setPoint} geo={geo} focus={focus} />
        <LocationCard point={point} geo={geo} geoError={geoError} />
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
            key={formKey}
            options={options}
            value={form}
            onChange={onFormChange}
            hints={autoHints}
            onSubmit={submit}
            onReset={resetForm}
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
        <ReportModal state={report} onClose={closeReport} />
        <HistoryModal
          open={historyOpen}
          entries={history}
          onClose={() => setHistoryOpen(false)}
          onOpenReport={openFromHistory}
          onRestore={restoreFromHistory}
          onRemove={(id) => setHistory(removeHistory(id))}
          onClear={() => setHistory(clearHistory())}
        />
        <footer className="prefs-bar">
          <div className="segmented small" role="radiogroup" aria-label={tr('Тема оформления', 'Color theme')}>
            {(['light', 'dark'] as const).map((t) => (
              <button
                type="button"
                key={t}
                role="radio"
                aria-checked={theme === t}
                className={theme === t ? 'on' : ''}
                onClick={() => changeTheme(t)}
              >
                <span aria-hidden="true">{t === 'light' ? '☀' : '☾'}</span>{' '}
                {t === 'light' ? tr('Светлая', 'Light') : tr('Тёмная', 'Dark')}
              </button>
            ))}
          </div>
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
