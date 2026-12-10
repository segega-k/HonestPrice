import type { DistrictsResponse, LatLon, LocationInfo, MetroStation } from '@contract';
import L from 'leaflet';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { useEffect, useMemo, useState } from 'react';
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
import { distance } from '../format';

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
const METRO_MIN_ZOOM = 12; // stations are shown from this zoom
const METRO_LABELS_ZOOM = 15; // station names are always visible from this zoom
const FOCUS_ZOOM = 16;

const METRO_STYLE: L.PathOptions = { color: '#fff', weight: 1.5, fillColor: '#d6336c', fillOpacity: 1 };
const DISTRICT_STYLE: L.PathOptions = {
  color: '#1f6feb',
  weight: 2,
  fillColor: '#1f6feb',
  fillOpacity: 0.07,
  interactive: false,
};
const METRO_LINE_STYLE: L.PathOptions = { color: '#d6336c', weight: 2.5, dashArray: '6 6', interactive: false };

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
  const [metro, setMetro] = useState<MetroStation[]>([]);
  const [districts, setDistricts] = useState<DistrictsResponse | null>(null);

  // reference layers: optional decoration, so failures are ignored
  useEffect(() => {
    let alive = true;
    api
      .metro()
      .then((m) => alive && Array.isArray(m) && setMetro(m))
      .catch(() => {});
    api
      .districts()
      .then((d) => alive && d?.type === 'FeatureCollection' && setDistricts(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const districtCode = geo?.district?.code ?? null;
  const district = useMemo(
    () => districts?.features.find((f) => f.properties.code === districtCode) ?? null,
    [districts, districtCode],
  );
  const nearest = geo?.nearest_metro;
  const hasMetroCoords = nearest && Number.isFinite(nearest.lat) && Number.isFinite(nearest.lon);
  const showLabels = zoom >= METRO_LABELS_ZOOM;

  return (
    <MapContainer
      center={TASHKENT_CENTER}
      zoom={INITIAL_ZOOM}
      minZoom={11}
      maxBounds={TASHKENT_BOUNDS}
      className="map"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapEvents onPick={onChange} onZoom={setZoom} />
      <FlyTo focus={focus} />

      {district && (
        // GeoJSON data is not reactive in react-leaflet: remount on district change
        <GeoJSON key={district.properties.code} data={district} style={DISTRICT_STYLE} interactive={false} />
      )}

      {value && geo && hasMetroCoords && (
        <Polyline
          positions={[
            [value.lat, value.lon],
            [nearest.lat, nearest.lon],
          ]}
          pathOptions={METRO_LINE_STYLE}
        >
          <Tooltip permanent direction="center" className="metro-distance">
            {distance(nearest.distance_m)} до м. {nearest.name}
          </Tooltip>
        </Polyline>
      )}

      {zoom >= METRO_MIN_ZOOM &&
        metro.map((s) => (
          <CircleMarker
            // Tooltip options are not reactive: remount when labels switch mode
            key={`${s.name}-${s.lat}-${s.lon}-${showLabels}`}
            center={[s.lat, s.lon]}
            radius={zoom >= 14 ? 6 : 4.5}
            pathOptions={METRO_STYLE}
            bubblingMouseEvents
          >
            <Tooltip direction="top" offset={[0, -4]} permanent={showLabels} className="metro-label">
              м. {s.name}
            </Tooltip>
          </CircleMarker>
        ))}

      {value && (
        <Marker
          position={[value.lat, value.lon]}
          icon={icon}
          draggable
          keyboard
          alt="Выбранная точка"
          eventHandlers={{
            dragend: (e) => {
              const ll = (e.target as L.Marker).getLatLng();
              onChange({ lat: ll.lat, lon: ll.lng });
            },
          }}
        />
      )}
    </MapContainer>
  );
}
