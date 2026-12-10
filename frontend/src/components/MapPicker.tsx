import type { DistrictsResponse, LatLon, LocationInfo, MapPoint, NearbyPlace } from '@contract';
import L from 'leaflet';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { Fragment, useEffect, useState } from 'react';
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { api } from '../api';
import { tr } from '../i18n';
import { distance } from '../format';
import { BuildingYearsLayer } from './BuildingYearsLayer';
import {
  MapFilters,
  type MapPrefs,
  PLACE_KINDS,
  PLACE_LAYERS,
  type PlaceKind,
  type TrafficState,
  loadPrefs,
  savePrefs,
} from './MapFilters';
import { YANDEX_MAPS_API_KEY, YandexTrafficLayer } from './YandexTrafficLayer';

// Leaflet's default icon paths break under bundlers — set them explicitly.
const icon = L.icon({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

const TASHKENT_CENTER: [number, number] = [41.3111, 69.2797];
const TASHKENT_BOUNDS: [[number, number], [number, number]] = [
  [41.1, 69.0],
  [41.5, 69.55],
];
const INITIAL_ZOOM = 12;
const POINTS_MIN_ZOOM = 12; // metro / schools / malls / markets / hospitals are shown from this zoom
const METRO_LABELS_ZOOM = 15; // station names are always visible from this zoom
const FOCUS_ZOOM = 16;

const OSM_TILES = {
  url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  subdomains: 'abc',
};

const placeStyle = (kind: PlaceKind): L.PathOptions => ({
  color: '#fff',
  weight: 1.5,
  fillColor: PLACE_LAYERS[kind].color,
  fillOpacity: 1,
});
const lineStyle = (kind: PlaceKind): L.PathOptions => ({
  color: PLACE_LAYERS[kind].color,
  weight: 2.5,
  dashArray: '6 6',
  interactive: false,
});
/** Names that already say what the place is («Городская больница №1», «Семейная поликлиника №19»). */
export const HOSPITAL_NAME = /больниц|поликлиник|госпитал|клиник|диспансер|hospital|clinic|kasalxona|poliklinika/i;
/** «до м. Чиланзар», «до школы №64», «до ТЦ Next». */
const NEAREST_TEXT: Record<PlaceKind, (name: string) => string> = {
  metro: (n) => tr(`до м. ${n}`, `to metro ${n}`),
  school: (n) =>
    /школ|лице|гимнази|school/i.test(n) ? tr(`до «${n}»`, `to “${n}”`) : tr(`до школы «${n}»`, `to school “${n}”`),
  mall: (n) => (/тц|трц|торгов|mall|молл/i.test(n) ? tr(`до «${n}»`, `to “${n}”`) : tr(`до ТЦ «${n}»`, `to mall “${n}”`)),
  market: (n) =>
    /рын|базар|bozor|bazaar|market/i.test(n) ? tr(`до «${n}»`, `to “${n}”`) : tr(`до рынка «${n}»`, `to market “${n}”`),
  hospital: (n) =>
    HOSPITAL_NAME.test(n) ? tr(`до «${n}»`, `to “${n}”`) : tr(`до больницы «${n}»`, `to hospital “${n}”`),
};

// ───── layer data: loaded once per page, lazily when first needed; failures are ignored (retried next time) ─────
const pointsCache: Partial<Record<PlaceKind, Promise<MapPoint[]>>> = {};
function loadPoints(kind: PlaceKind): Promise<MapPoint[]> {
  if (!pointsCache[kind]) {
    const req = kind === 'metro' ? api.metro() : api.pois(kind);
    pointsCache[kind] = req
      .then((r) =>
        Array.isArray(r) ? r.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) : [],
      )
      .catch((e) => {
        delete pointsCache[kind];
        throw e;
      });
  }
  return pointsCache[kind]!;
}
const DISTRICT_STYLE: L.PathOptions = {
  color: '#1f6feb',
  weight: 2,
  fillColor: '#1f6feb',
  fillOpacity: 0.07,
  interactive: false,
};

type DistrictFeature = DistrictsResponse['features'][number];

/** Ray casting on one ring of [lon, lat] points. */
function inRing(ring: number[][], lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is the point inside the district (Polygon / MultiPolygon, holes respected)? */
export function inDistrict(f: DistrictFeature, p: LatLon): boolean {
  const g = f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polygons.some(
    ([outer, ...holes]) => inRing(outer, p.lon, p.lat) && !holes.some((h) => inRing(h, p.lon, p.lat)),
  );
}

function MapEvents({ onPick, onZoom }: { onPick: (p: LatLon) => void; onZoom: (z: number) => void }) {
  const map = useMapEvents({
    click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }),
    zoomend: () => onZoom(map.getZoom()),
  });
  return null;
}

/** Pans/zooms the map whenever `focus` changes (address search). */
function FlyTo({ focus }: { focus: MapFocus | null }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lon], Math.max(map.getZoom(), FOCUS_ZOOM), { duration: 0.8 });
  }, [focus, map]);
  return null;
}

/** A new object each time the map must move there (even to the same coordinates). */
export type MapFocus = LatLon;

interface Props {
  value: LatLon | null;
  onChange: (p: LatLon) => void;
  /** Lookup result for `value`; used for the district highlight and the metro line. */
  geo: LocationInfo | null;
  focus: MapFocus | null;
}

export function MapPicker({ value, onChange, geo, focus }: Props) {
  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const [points, setPoints] = useState<Partial<Record<PlaceKind, MapPoint[]>>>({});
  const [districts, setDistricts] = useState<DistrictsResponse | null>(null);
  const [prefs, setPrefs] = useState<MapPrefs>(loadPrefs);
  // «Дороги»: live traffic on a Yandex map (needs VITE_YANDEX_MAPS_API_KEY)
  const [traffic, setTraffic] = useState<TrafficState>({ status: YANDEX_MAPS_API_KEY ? 'loading' : 'no-key', level: null });

  const changePrefs = (p: MapPrefs) => {
    if (p.mode !== prefs.mode && YANDEX_MAPS_API_KEY) setTraffic({ status: 'loading', level: null });
    setPrefs(p);
    savePrefs(p);
  };

  // district boundaries: always shown for the selected point; optional decoration, so failures are ignored
  useEffect(() => {
    let alive = true;
    api
      .districts()
      .then((d) => alive && d?.type === 'FeatureCollection' && setDistricts(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // point layers are loaded when first switched on
  useEffect(() => {
    let alive = true;
    for (const k of PLACE_KINDS) {
      if (!prefs.layers[k] || points[k]) continue;
      loadPoints(k)
        .then((list) => alive && setPoints((p) => ({ ...p, [k]: list })))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [prefs.layers, points]);

  // The highlighted district. While the address of a new point is being looked up (geo = null), the outline
  // stays if the new point is in the same district: clicking another house nearby must not make it blink.
  const [district, setDistrict] = useState<DistrictFeature | null>(null);
  const lookupCode = geo?.district?.code ?? null;
  useEffect(() => {
    if (!districts) return;
    if (geo) {
      setDistrict(districts.features.find((f) => f.properties.code === lookupCode) ?? null);
    } else {
      setDistrict((d) => (d && value && inDistrict(d, value) ? d : null));
    }
  }, [districts, geo, lookupCode, value]);
  const nearestOf: Record<PlaceKind, NearbyPlace | null | undefined> = {
    metro: geo?.nearest_metro,
    school: geo?.nearest_school,
    mall: geo?.nearest_mall,
    market: geo?.nearest_market,
    hospital: geo?.nearest_hospital,
  };
  const showMetroLabels = zoom >= METRO_LABELS_ZOOM;
  const roads = prefs.mode === 'roads';
  const yandexOn = roads && traffic.status !== 'no-key' && traffic.status !== 'error';
  // the OSM basemap stays until the Yandex map is on screen; without Yandex the «Дороги» basemap is muted
  const showOsm = !(roads && traffic.status === 'ready');
  const muted = roads;

  return (
    <>
      <MapContainer
        center={TASHKENT_CENTER}
        zoom={INITIAL_ZOOM}
        minZoom={11}
        maxBounds={TASHKENT_BOUNDS}
        className="map"
      >
        {showOsm && (
          <TileLayer
            // className is not reactive: remount when the basemap style changes
            key={muted ? 'muted' : 'normal'}
            className={muted ? 'base-tiles muted' : 'base-tiles'}
            attribution={OSM_TILES.attribution}
            url={OSM_TILES.url}
            subdomains={OSM_TILES.subdomains}
          />
        )}
        {prefs.mode === 'years' && <BuildingYearsLayer />}
        {yandexOn && (
          <YandexTrafficLayer
            apiKey={YANDEX_MAPS_API_KEY}
            onReady={() => setTraffic((t) => ({ ...t, status: 'ready' }))}
            onLevel={(level) => setTraffic((t) => ({ ...t, level }))}
            onError={() => setTraffic({ status: 'error', level: null })}
          />
        )}
        <MapEvents onPick={onChange} onZoom={setZoom} />
        <FlyTo focus={focus} />

        {district && (
          // GeoJSON data is not reactive in react-leaflet: remount on district change
          <GeoJSON key={district.properties.code} data={district} style={DISTRICT_STYLE} interactive={false} />
        )}

        {value &&
          PLACE_KINDS.map((k) => {
            const n = nearestOf[k];
            if (!prefs.layers[k] || !n || !Number.isFinite(n.lat) || !Number.isFinite(n.lon)) return null;
            return (
              <Fragment key={`line-${k}`}>
                <Polyline
                  positions={[
                    [value.lat, value.lon],
                    [n.lat, n.lon],
                  ]}
                  pathOptions={lineStyle(k)}
                />
                {/* label at the place's end of the line: labels of short lines don't pile up at the point */}
                <CircleMarker center={[n.lat, n.lon]} radius={0} pathOptions={{ opacity: 0, interactive: false }}>
                  <Tooltip permanent direction="top" offset={[0, -6]} className={`nearest-distance nearest-${k}`}>
                    {distance(n.distance_m)} {NEAREST_TEXT[k](n.name)}
                  </Tooltip>
                </CircleMarker>
              </Fragment>
            );
          })}

        {zoom >= POINTS_MIN_ZOOM &&
          PLACE_KINDS.map(
            (k) =>
              prefs.layers[k] &&
              points[k]?.map((s) => {
                const permanent = k === 'metro' && showMetroLabels;
                return (
                  <CircleMarker
                    // Tooltip options are not reactive: remount when labels switch mode
                    key={`${k}-${s.name}-${s.lat}-${s.lon}-${permanent}`}
                    center={[s.lat, s.lon]}
                    radius={k === 'metro' ? (zoom >= 14 ? 6 : 4.5) : zoom >= 15 ? 5 : 3.5}
                    pathOptions={placeStyle(k)}
                    bubblingMouseEvents
                  >
                    <Tooltip direction="top" offset={[0, -4]} permanent={permanent} className={`place-label place-${k}`}>
                      {k === 'metro' ? `${tr('м.', 'metro')} ${s.name}` : s.name}
                    </Tooltip>
                  </CircleMarker>
                );
              }),
          )}

        {value && (
          <Marker
            position={[value.lat, value.lon]}
            icon={icon}
            draggable
            keyboard
            alt={tr('Выбранная точка', 'Selected point')}
            eventHandlers={{
              dragend: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                onChange({ lat: ll.lat, lon: ll.lng });
              },
            }}
          />
        )}
      </MapContainer>
      {roads && (traffic.status === 'no-key' || traffic.status === 'error') && (
        <div className="map-splash" role="status">
          <p>
            {traffic.status === 'no-key'
              ? tr(
                  'Добавьте, пожалуйста, переменную с API-ключом Яндекс Карт (VITE_YANDEX_MAPS_API_KEY) либо перейдите на другой вид карты.',
                  'Please add the Yandex Maps API key variable (VITE_YANDEX_MAPS_API_KEY) or switch to another map view.',
                )
              : tr(
                  'Не удалось загрузить Яндекс Карты. Проверьте API-ключ и подключение к интернету либо перейдите на другой вид карты.',
                  'Yandex Maps could not be loaded. Check the API key and the internet connection or switch to another map view.',
                )}
          </p>
        </div>
      )}
      <MapFilters prefs={prefs} onChange={changePrefs} zoom={zoom} traffic={traffic} />
    </>
  );
}
