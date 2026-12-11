// A place picked with a finger, and the ring around it that Find a moment searches inside.
import { GeoJSONSource, Layer, type LngLat } from '@maplibre/maplibre-react-native';
import { useMemo } from 'react';
import { FIXED, useTheme } from '@/theme';
import { Frame } from './frame';

const RING_STEPS = 64;
const METRES_PER_DEG_LAT = 111_320;

/** A circle on the ground as a polygon; close enough to round at the radii a street search uses. */
const ring = ([lon, lat]: LngLat, metres: number): LngLat[] => {
  const dLat = metres / METRES_PER_DEG_LAT;
  const dLon = metres / (METRES_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return Array.from({ length: RING_STEPS + 1 }, (_, step) => {
    const turn = (step / RING_STEPS) * 2 * Math.PI;
    return [lon + dLon * Math.cos(turn), lat + dLat * Math.sin(turn)];
  });
};

export interface PlaceMapProps {
  place: LngLat | null;
  radiusM: number;
  onPlace: (place: LngLat) => void;
  /** What the map frames before anything is picked: where the fleet is. */
  seats?: LngLat[];
}

export function PlaceMap({ place, radiusM, onPlace, seats = [] }: PlaceMapProps) {
  const { c } = useTheme();
  const shape = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: place
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Polygon', coordinates: [ring(place, radiusM)] },
            },
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: place } },
          ]
        : [],
    }),
    [place, radiusM],
  );

  return (
    <Frame seats={seats} fitLabel="Fit the fleet" onPress={({ lngLat }) => onPlace(lngLat)}>
      <GeoJSONSource id="place" data={shape}>
        <Layer
          id="place-fill"
          type="fill"
          source="place"
          filter={['==', ['geometry-type'], 'Polygon']}
          paint={{ 'fill-color': c.accent, 'fill-opacity': 0.14 }}
        />
        <Layer
          id="place-edge"
          type="line"
          source="place"
          filter={['==', ['geometry-type'], 'Polygon']}
          paint={{ 'line-color': c.accent, 'line-width': 2 }}
        />
        <Layer
          id="place-pin"
          type="circle"
          source="place"
          filter={['==', ['geometry-type'], 'Point']}
          paint={{
            'circle-radius': 7,
            'circle-color': c.accent,
            'circle-stroke-width': 2.5,
            'circle-stroke-color': FIXED.ink,
          }}
        />
      </GeoJSONSource>
    </Frame>
  );
}
