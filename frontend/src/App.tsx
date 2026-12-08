import type { EstimateResponse, GeoLookupResponse, LatLon, OptionsResponse } from '@contract';
import { useEffect, useState } from 'react';
import { api } from './api';
import { ApartmentForm, EMPTY_FORM, type FormState, toRequest } from './components/ApartmentForm';
import { MapPicker } from './components/MapPicker';
import { ResultPanel } from './components/ResultPanel';

export function App() {
  const [options, setOptions] = useState<OptionsResponse | null>(null);
  const [point, setPoint] = useState<LatLon | null>(null);
  const [geo, setGeo] = useState<GeoLookupResponse | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [result, setResult] = useState<EstimateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.options().then(setOptions).catch((e) => setError(String(e.message)));
  }, []);

  // After a click on the map: ask the backend what it knows about this point.
  useEffect(() => {
    if (!point) return;
    let cancelled = false;
    setGeo(null);
    setGeoError(null);
    api
      .lookup(point.lat, point.lon)
      .then((g) => {
        if (cancelled) return;
        setGeo(g);
        // prefill building data the user hasn't entered yet
        setForm((f) => ({
          ...f,
          floors_total: f.floors_total || (g.building.floors_total?.toString() ?? ''),
          year_built: f.year_built || (g.building.year_built?.toString() ?? ''),
        }));
      })
      .catch((e) => !cancelled && setGeoError(e.message));
    return () => {
      cancelled = true;
    };
  }, [point]);

  const submit = async () => {
    if (!point) return;
    setLoading(true);
    setError(null);
    try {
      setResult(await api.estimate(toRequest(form, point)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="layout">
      <div className="left">
        <MapPicker value={point} onChange={setPoint} />
        <div className="geo-card">
          {!point && <span className="muted">Нажмите на карту, чтобы отметить квартиру</span>}
          {point && !geo && !geoError && <span className="muted">Определяем адрес…</span>}
          {geoError && <span className="error">{geoError}</span>}
          {geo && (
            <>
              <div>
                <b>{geo.address ?? 'Адрес не найден'}</b>
              </div>
              <div className="muted">
                {geo.district?.name}
                {geo.nearest_metro &&
                  ` · м. ${geo.nearest_metro.name} — ${(geo.nearest_metro.distance_m / 1000).toFixed(1)} км`}
                {` · до центра ${geo.distance_to_center_km.toFixed(1)} км`}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="right">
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
            canSubmit={!!point && !geoError}
            loading={loading}
          />
        ) : (
          !error && <p className="muted">Загрузка…</p>
        )}
        {error && <p className="error">{error}</p>}
        {result && <ResultPanel result={result} />}
      </div>
    </div>
  );
}
