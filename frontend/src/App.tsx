import type { EstimateResponse, GeoLookupResponse, GeoSearchResult, LatLon, OptionsResponse } from '@contract';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiRequestError, api, errorMessage, isAbort } from './api';
import { AddressSearch } from './components/AddressSearch';
import { ApartmentForm, EMPTY_FORM, type FormState, toRequest } from './components/ApartmentForm';
import { type MapFocus, MapPicker } from './components/MapPicker';
import { ResultPanel } from './components/ResultPanel';
import { distance } from './format';
import { blockReason, validate } from './validation';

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
        // prefill building data the user hasn't entered yet
        setForm((f) => ({
          ...f,
          floors_total: f.floors_total || (g.building.floors_total?.toString() ?? ''),
          year_built: f.year_built || (g.building.year_built?.toString() ?? ''),
        }));
      })
      .catch((e) => {
        if (isAbort(e)) return;
        const outside = e instanceof ApiRequestError && e.status === 422;
        setGeoError({ text: errorMessage(e), outside });
      });
    return () => ctrl.abort();
  }, [point]);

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
                {geo.nearest_metro && ` · м. ${geo.nearest_metro.name} — ${distance(geo.nearest_metro.distance_m)}`}
                {` · до центра ${geo.distance_to_center_km.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км`}
              </div>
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
            onChange={setForm}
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
