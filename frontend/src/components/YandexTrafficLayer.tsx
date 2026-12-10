import L from 'leaflet';
import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import { getLang } from '../i18n';

/**
 * Live traffic for the «Дороги» map mode: a Yandex map with the traffic layer under the Leaflet panes.
 *
 * Yandex traffic data may only be shown on a Yandex map (API terms), so in this mode the Yandex map
 * replaces the OSM basemap; our layers (district, points, marker) stay on top in Leaflet. The Yandex map
 * is not interactive: Leaflet handles the mouse and the Yandex map follows its center and zoom.
 *
 * Yandex Maps JavaScript API 2.1: https://yandex.ru/dev/jsapi-v2-1/doc/ru/ (key: README.md).
 */

/** Key from frontend/.env.local (VITE_YANDEX_MAPS_API_KEY); '' when not set. */
export const YANDEX_MAPS_API_KEY: string = (import.meta.env.VITE_YANDEX_MAPS_API_KEY ?? '').trim();

/* eslint-disable @typescript-eslint/no-explicit-any -- the Yandex API ships without types */
declare global {
  interface Window {
    ymaps?: any;
  }
}

const LOAD_TIMEOUT_MS = 15_000;
let loading: Promise<any> | null = null;

/** Loads the Yandex Maps API once per page. */
function loadYandexMaps(apiKey: string): Promise<any> {
  loading ??= new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT_MS);
    const done = (fn: () => void) => {
      clearTimeout(timer);
      fn();
    };
    const s = document.createElement('script');
    const lang = getLang() === 'en' ? 'en_US' : 'ru_RU';
    s.src = `https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(apiKey)}&lang=${lang}`;
    s.async = true;
    s.onload = () => {
      if (!window.ymaps) return done(() => reject(new Error('no ymaps')));
      window.ymaps.ready(
        () => done(() => resolve(window.ymaps)),
        (e: unknown) => done(() => reject(e)),
      );
    };
    s.onerror = () => done(() => reject(new Error('script failed')));
    document.head.appendChild(s);
  }).catch((e) => {
    loading = null; // allow a retry next time the mode is switched on
    throw e;
  });
  return loading;
}

interface Props {
  apiKey: string;
  /** The Yandex map is on screen (the OSM basemap can go). */
  onReady: () => void;
  /** City traffic score 0–10 («баллы»), null when Yandex does not report one. */
  onLevel: (level: number | null) => void;
  onError: () => void;
}

export function YandexTrafficLayer({ apiKey, onReady, onLevel, onError }: Props) {
  const map = useMap();

  useEffect(() => {
    let alive = true;
    let ymap: any = null;
    let provider: any = null;
    const container = map.getContainer();
    const div = L.DomUtil.create('div', 'yandex-base');
    container.insertBefore(div, container.firstChild);

    const follow = () => {
      const c = map.getCenter();
      ymap?.setCenter([c.lat, c.lng], map.getZoom(), { duration: 0 });
    };
    const followZoom = (e: L.ZoomAnimEvent) => ymap?.setCenter([e.center.lat, e.center.lng], e.zoom, { duration: 0 });
    const fit = () => ymap?.container.fitToViewport();
    const report = () => {
      const level = provider?.state.get('level');
      onLevel(typeof level === 'number' && Number.isFinite(level) ? level : null);
    };

    loadYandexMaps(apiKey)
      .then((ymaps) => {
        if (!alive) return;
        const c = map.getCenter();
        ymap = new ymaps.Map(
          div,
          { center: [c.lat, c.lng], zoom: map.getZoom(), controls: [], type: 'yandex#map' },
          { suppressMapOpenBlock: true, yandexMapDisablePoiInteractivity: true },
        );
        ymap.behaviors.disable(['drag', 'scrollZoom', 'dblClickZoom', 'multiTouch', 'rightMouseButtonMagnifier']);
        provider = new ymaps.traffic.provider.Actual({}, { infoLayerShown: false });
        provider.setMap(ymap);
        provider.state.events.add('change', report);
        report();
        map.on('move', follow);
        map.on('zoomanim', followZoom);
        map.on('resize', fit);
        container.classList.add('with-yandex');
        onReady();
      })
      .catch(() => alive && onError());

    return () => {
      alive = false;
      map.off('move', follow);
      map.off('zoomanim', followZoom);
      map.off('resize', fit);
      provider?.setMap(null);
      ymap?.destroy();
      div.remove();
      container.classList.remove('with-yandex');
    };
    // callbacks are read when events fire; re-creating the Yandex map on every render would be wasteful
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, apiKey]);

  return null;
}
