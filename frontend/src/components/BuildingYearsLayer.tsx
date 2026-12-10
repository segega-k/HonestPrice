import { BUILDINGS_TILE_ZOOM, type BuildingFootprint } from '@contract';
import L from 'leaflet';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Marker, Pane, WMSTileLayer, useMap, useMapEvents } from 'react-leaflet';
import { api } from '../api';

/** Age Tashkent building age map (Tashkent khokimiyat), public WMS. */
const AGE_WMS_URL = 'https://maps.tashkent.uz/agemaps/geoserver/age_tashkent/wms';
// a stable object: react-leaflet reloads all WMS tiles whenever `params` changes identity
const AGE_WMS_PARAMS: L.WMSParams = { layers: 'age_tashkent:ho_tashkent_wgs', format: 'image/png', transparent: true };
const AGE_WMS_ATTRIBUTION = '<a href="https://age.tashkent.uz">Age Tashkent</a>';

/** Period colors of the Age Tashkent layer, for the legend. */
/** Labels are year ranges; the first and the last one are translated where shown (see ageLabel). */
export const AGE_LEGEND: { label: string; color: string }[] = [
  { label: 'до 1872', color: '#FFB301' },
  { label: '1878–1916', color: '#FF7801' },
  { label: '1917–1940', color: '#FF3C01' },
  { label: '1941–1957', color: '#FF0109' },
  { label: '1958–1965', color: '#FF017C' },
  { label: '1966–1983', color: '#0066FE' },
  { label: '1984–1990', color: '#0178FF' },
  { label: '1991–1999', color: '#01BBFF' },
  { label: '2000–2007', color: '#29DFFF' },
  { label: '2008–2015', color: '#01FFFB' },
  { label: '2016–2025', color: '#09FF01' },
  { label: 'нет данных', color: '#ACACAC' },
];

const MAX_LABELS = 400;
const MAX_TILES = 40; // safety net: never request more tiles than this for one view
const CONCURRENCY = 4;
const DEBOUNCE_MS = 250;
const RETRY_AFTER_MS = 30_000;

// ───── tile maths (slippy map, Web Mercator) ─────
const lonToTileX = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const latToTileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

// ───── module-level cache: survives toggling the layer off and on ─────
type TileEntry = { state: 'loading' } | { state: 'ok'; buildings: BuildingFootprint[] } | { state: 'failed'; at: number };
const tiles = new Map<string, TileEntry>();
const queue: { key: string; x: number; y: number }[] = [];
let running = 0;
const listeners = new Set<() => void>();

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const { key, x, y } = queue.shift()!;
    running++;
    api
      .buildings(x, y)
      .then((r) => tiles.set(key, { state: 'ok', buildings: Array.isArray(r?.buildings) ? r.buildings : [] }))
      .catch(() => tiles.set(key, { state: 'failed', at: Date.now() }))
      .finally(() => {
        running--;
        listeners.forEach((l) => l());
        pump();
      });
  }
}

/** Queues the tiles that are not cached yet; tiles that left the view are dropped from the queue. */
function request(wanted: { x: number; y: number }[]) {
  const keys = new Set(wanted.map((t) => `${t.x}/${t.y}`));
  for (let i = queue.length - 1; i >= 0; i--) {
    if (!keys.has(queue[i].key)) {
      tiles.delete(queue[i].key);
      queue.splice(i, 1);
    }
  }
  for (const { x, y } of wanted) {
    const key = `${x}/${y}`;
    const e = tiles.get(key);
    if (e && (e.state !== 'failed' || Date.now() - e.at < RETRY_AFTER_MS)) continue;
    tiles.set(key, { state: 'loading' });
    queue.push({ key, x, y });
  }
  pump();
}

const icons = new Map<number, L.DivIcon>();
const yearIcon = (year: number) => {
  let i = icons.get(year);
  if (!i) {
    i = L.divIcon({ className: 'year-label', html: String(year), iconSize: [34, 14], iconAnchor: [17, 7] });
    icons.set(year, i);
  }
  return i;
};

/** Year labels on each building, from the backend (/geo/buildings), only for the tiles in view. */
function YearLabels() {
  const map = useMap();
  const [labels, setLabels] = useState<BuildingFootprint[]>([]);
  const timer = useRef<number | undefined>(undefined);

  const collect = useCallback(() => {
    if (map.getZoom() < BUILDINGS_TILE_ZOOM) {
      setLabels([]);
      return;
    }
    const b = map.getBounds();
    const z = BUILDINGS_TILE_ZOOM;
    const x0 = lonToTileX(b.getWest(), z);
    const x1 = lonToTileX(b.getEast(), z);
    const y0 = latToTileY(b.getNorth(), z);
    const y1 = latToTileY(b.getSouth(), z);
    const wanted: { x: number; y: number }[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) wanted.push({ x, y });
    if (wanted.length > MAX_TILES) return;
    request(wanted);

    const padded = b.pad(0.1);
    const out: BuildingFootprint[] = [];
    outer: for (const { x, y } of wanted) {
      const e = tiles.get(`${x}/${y}`);
      if (e?.state !== 'ok') continue;
      for (const bd of e.buildings) {
        if (!Array.isArray(bd.center) || !padded.contains(bd.center)) continue;
        out.push(bd);
        if (out.length >= MAX_LABELS) break outer;
      }
    }
    setLabels(out);
  }, [map]);

  const schedule = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(collect, DEBOUNCE_MS);
  }, [collect]);

  useMapEvents({ moveend: schedule });

  useEffect(() => {
    collect();
    listeners.add(schedule);
    return () => {
      listeners.delete(schedule);
      window.clearTimeout(timer.current);
    };
  }, [collect, schedule]);

  return (
    <Pane name="building-years" style={{ zIndex: 450, pointerEvents: 'none' }}>
      {labels.map((b) => (
        <Marker
          key={`${b.center[0]},${b.center[1]}`}
          position={b.center}
          icon={yearIcon(b.year)}
          interactive={false}
          keyboard={false}
          pane="building-years"
        />
      ))}
    </Pane>
  );
}

/** Raster Age Tashkent overlay + per-building year labels from BUILDINGS_TILE_ZOOM. */
export function BuildingYearsLayer() {
  return (
    <>
      <WMSTileLayer
        url={AGE_WMS_URL}
        params={AGE_WMS_PARAMS}
        opacity={0.75}
        zIndex={2}
        attribution={AGE_WMS_ATTRIBUTION}
      />
      <YearLabels />
    </>
  );
}
