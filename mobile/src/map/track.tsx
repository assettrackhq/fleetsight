// A stretch of driving: the line, where it began and where it ended.
import { GeoJSONSource, Layer, type LngLat } from '@maplibre/maplibre-react-native';
import { useMemo } from 'react';
import type { TrackPoint } from '@/api/schema';
import { useTheme } from '@/theme';
import { Frame } from './frame';

export interface TrackMapProps {
  points: TrackPoint[];
  /** One moment of the stretch, such as the message a list has open. */
  pin?: { lat: number; lon: number } | null;
  fitLabel?: string;
}

export function TrackMap({ points, pin = null, fitLabel = 'Fit the track' }: TrackMapProps) {
  const { c } = useTheme();
  const path = useMemo<LngLat[]>(
    () => points.map((p) => [p.position.longitude, p.position.latitude]),
    [points],
  );
  // The pin is part of what the camera must hold: a card with a place but no track is still
  // somewhere, and a fit with nothing in it leaves the map at its starting view.
  const seats = useMemo<LngLat[]>(
    () => (pin ? [...path, [pin.lon, pin.lat] as LngLat] : path),
    [path, pin],
  );

  const line = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features:
        path.length < 2
          ? []
          : [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: path },
              },
            ],
    }),
    [path],
  );

  const ends = useMemo<GeoJSON.FeatureCollection>(() => {
    const mark = (at: LngLat, colour: string): GeoJSON.Feature => ({
      type: 'Feature',
      properties: { colour },
      geometry: { type: 'Point', coordinates: at },
    });
    const marks: GeoJSON.Feature[] = [];
    const first = path[0];
    const last = path[path.length - 1];
    // A card with a place and no track has only the pin to draw, and it is the whole point of
    // the map it is on.
    if (first && last) {
      marks.push(mark(first, c.success));
      if (last !== first) marks.push(mark(last, c.danger));
    }
    if (pin) marks.push(mark([pin.lon, pin.lat], c.accent));
    return { type: 'FeatureCollection', features: marks };
  }, [path, pin, c]);

  return (
    <Frame seats={seats} refit fitLabel={fitLabel}>
      <GeoJSONSource id="track" data={line} lineMetrics>
        <Layer
          id="track-line"
          type="line"
          source="track"
          layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          paint={{ 'line-color': c.accent, 'line-width': 4, 'line-opacity': 0.9 }}
        />
      </GeoJSONSource>
      <GeoJSONSource id="track-ends" data={ends}>
        <Layer
          id="track-end-dots"
          type="circle"
          source="track-ends"
          paint={{
            'circle-radius': 7,
            'circle-color': ['get', 'colour'],
            'circle-stroke-width': 2,
            'circle-stroke-color': c.card,
          }}
        />
      </GeoJSONSource>
    </Frame>
  );
}
