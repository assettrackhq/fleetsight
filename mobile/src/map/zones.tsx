// Zones under the fleet: each filled faintly and outlined in its own colour, a line zone as its route
// over a band its width across, and its name in that colour on the map's own halo.
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { type ReactNode, useMemo } from 'react';
import type { Zone } from '@/api/schema';
import { zoneNames, zoneOutlines, zoneSeats } from '@/domain/zones';
import { useTheme } from '@/theme';
import { Frame as Bounded } from '@/ui';
import { Frame } from './frame';
import type { ZoneShapes } from './port';
import { hostedMapOffline } from './style';

type DrawnZone = Pick<Zone, 'id' | 'name' | 'colour' | 'shape'>;

/** The deepest zoom a band is scaled to; MapLibre interpolates its width between 0 and this. */
const MAX_ZOOM = 24;
/** Below this the names crowd the fleet's dots, so only the outlines are drawn. */
const NAMES_ZOOM = 10;

export function ZoneLayer({ zones }: { zones: readonly DrawnZone[] }) {
  const { c } = useTheme();
  const outlines = useMemo<ZoneShapes>(() => zoneOutlines(zones), [zones]);
  const names = useMemo<ZoneShapes>(() => zoneNames(zones), [zones]);
  const band = [
    'interpolate',
    ['exponential', 2],
    ['zoom'],
    0,
    ['get', 'band'],
    MAX_ZOOM,
    ['*', ['get', 'band'], 2 ** MAX_ZOOM],
  ] as unknown as number;

  return (
    <>
      <GeoJSONSource id="zones" data={outlines}>
        <Layer
          id="zones-band"
          type="line"
          source="zones"
          filter={['==', ['geometry-type'], 'LineString']}
          layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          paint={{ 'line-color': ['get', 'colour'], 'line-opacity': 0.2, 'line-width': band }}
        />
        <Layer
          id="zones-fill"
          type="fill"
          source="zones"
          filter={['!=', ['geometry-type'], 'LineString']}
          paint={{ 'fill-color': ['get', 'colour'], 'fill-opacity': 0.14 }}
        />
        <Layer
          id="zones-line"
          type="line"
          source="zones"
          paint={{ 'line-color': ['get', 'colour'], 'line-width': 2 }}
        />
      </GeoJSONSource>
      {!hostedMapOffline() && (
        <GeoJSONSource id="zone-names" data={names}>
          <Layer
            id="zone-names"
            type="symbol"
            source="zone-names"
            minzoom={NAMES_ZOOM}
            layout={{
              'text-field': ['get', 'name'],
              'text-size': 12,
              'text-font': ['Open Sans Bold'],
            }}
            paint={{
              'text-color': ['get', 'colour'],
              'text-halo-color': c.card,
              'text-halo-width': 1.5,
            }}
          />
        </GeoJSONSource>
      )}
    </>
  );
}

/** One zone's shape on a framed map; a failed map leaves the caller's text equivalent standing. */
export function ZoneMap({
  zone,
  fallback,
  height = 230,
}: {
  zone: Zone;
  fallback?: ReactNode;
  height?: number;
}) {
  // Seats follow the shape alone, not the polled object or its name and colour: an equal answer,
  // a tick above this map or a rename must not hand the camera new seats and ease it away from
  // where the reader panned.
  const geometry = JSON.stringify(zone.shape);
  const shape = useMemo<Zone['shape']>(() => JSON.parse(geometry) as Zone['shape'], [geometry]);
  const seats = useMemo(() => zoneSeats({ shape }), [shape]);
  const drawn = useMemo<DrawnZone>(
    () => ({ id: zone.id, name: zone.name, colour: zone.colour, shape }),
    [shape, zone.id, zone.name, zone.colour],
  );
  const layers = useMemo(() => [drawn], [drawn]);
  return (
    <Bounded height={height}>
      <Frame seats={seats} refit fitLabel="Fit the zone" fallback={fallback}>
        <ZoneLayer zones={layers} />
      </Frame>
    </Bounded>
  );
}
