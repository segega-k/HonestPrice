import L from 'leaflet';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { MapContainer, Marker, TileLayer, useMapEvents } from 'react-leaflet';
import type { LatLon } from '@contract';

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

function ClickHandler({ onPick }: { onPick: (p: LatLon) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

interface Props {
  value: LatLon | null;
  onChange: (p: LatLon) => void;
}

export function MapPicker({ value, onChange }: Props) {
  return (
    <MapContainer
      center={TASHKENT_CENTER}
      zoom={12}
      minZoom={11}
      maxBounds={TASHKENT_BOUNDS}
      className="map"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClickHandler onPick={onChange} />
      {value && (
        <Marker
          position={[value.lat, value.lon]}
          icon={icon}
          draggable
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
