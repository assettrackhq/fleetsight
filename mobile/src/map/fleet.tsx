// The fleet as dots on a layer, not as a view per unit: a layer redraws without React. Past a few
// dozen units the dots are gathered into clusters, each ringed in the colour of what most of it is
// doing, and a tap on one opens it.
import {
  type CameraRef,
  GeoJSONSource,
  type GeoJSONSourceRef,
  Layer,
  type LngLat,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { useMemo, useRef } from 'react';
import type { Unit, Zone } from '@/api/schema';
import { placed as hasFix, UNIT_STATUS } from '@/domain/meta';
import { FIXED, toneColor, useTheme } from '@/theme';
import { Frame } from './frame';
import { type MarkerCollection, resolveMarkerPress } from './port';
import { hostedMapOffline } from './style';
import { ZoneLayer } from './zones';

const DOTS = 'fleet-dots';
const CLUSTERS = 'fleet-clusters';
/** An annotation on Apple's map sits on a shadow. A layer has none, so it sits on a soft ring. */
const HALO = 'fleet-halo';
/** A fingertip is wider than a dot, so a tap is answered from a box around the point. */
const REACH = 14;
/** Screen pixels within which dots are gathered; a thumb's width at the fleet's own zoom. */
const GATHER = 48;
/** The zoom past which every unit is its own dot again, however close they stand. */
const SPREAD_ZOOM = 14;

export interface FleetMapProps {
  units: Unit[];
  /** Drawn under the units, so a dot is never hidden by a zone. */
  zones?: Zone[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  fitLabel?: string;
}

export function FleetMap({
  units,
  zones = [],
  selectedId,
  onSelect,
  fitLabel = 'Fit the fleet',
}: FleetMapProps) {
  const { c } = useTheme();
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const source = useRef<GeoJSONSourceRef>(null);
  const placed = useMemo(() => units.filter(hasFix), [units]);
  const many = placed.length > 1;

  const data = useMemo<MarkerCollection>(
    () => ({
      type: 'FeatureCollection',
      features: placed.map((unit) => ({
        type: 'Feature',
        // The colour travels as a property, so a status change repaints the layer and the tone
        // table stays the one in src/domain.
        properties: {
          id: unit.id,
          colour: toneColor(c, UNIT_STATUS[unit.status].tone),
          moving: unit.status === 'moving' ? 1 : 0,
          size: unit.id === selectedId ? 10 : 7,
        },
        geometry: { type: 'Point', coordinates: [unit.position.longitude, unit.position.latitude] },
      })),
    }),
    [placed, selectedId, c],
  );

  const seats = useMemo<LngLat[]>(
    () => placed.map((u) => [u.position.longitude, u.position.latitude]),
    [placed],
  );

  const pick = async ({ point, lngLat }: { point: [number, number]; lngLat: LngLat }) => {
    const [x, y] = point;
    const found = await map.current?.queryRenderedFeatures(
      [
        [x - REACH, y - REACH],
        [x + REACH, y + REACH],
      ],
      { layers: [CLUSTERS, DOTS] },
    );
    const press = await resolveMarkerPress(lngLat, found ?? [], async (clusterId) =>
      source.current?.getClusterExpansionZoom(clusterId),
    );
    if (press.kind === 'cluster') {
      camera.current?.easeTo({
        center: press.coordinate,
        zoom: press.zoom ?? SPREAD_ZOOM,
        duration: 350,
      });
      return;
    }
    if (press.kind === 'marker') onSelect?.(press.id);
  };

  // Most of a cluster moving rings it green; otherwise the blue of a fleet parked.
  const ring = [
    'case',
    ['>=', ['*', 2, ['number', ['get', 'moving'], 0]], ['number', ['get', 'point_count'], 0]],
    toneColor(c, 'success'),
    toneColor(c, 'info'),
  ] as const;

  return (
    <Frame mapRef={map} cameraRef={camera} seats={seats} fitLabel={fitLabel} onPress={pick}>
      <ZoneLayer zones={zones} />
      <GeoJSONSource
        ref={source}
        id="fleet"
        data={data}
        cluster={many}
        clusterRadius={GATHER}
        clusterMaxZoom={SPREAD_ZOOM}
        clusterProperties={{ moving: ['+', ['get', 'moving']] }}
      >
        <Layer
          id={CLUSTERS}
          type="circle"
          source="fleet"
          filter={['has', 'point_count']}
          paint={{
            'circle-radius': ['step', ['get', 'point_count'], 16, 10, 20, 50, 25],
            'circle-color': c.card,
            'circle-stroke-width': 4,
            'circle-stroke-color': ring as unknown as string,
          }}
        />
        {!hostedMapOffline() && (
          <Layer
            id="fleet-counts"
            type="symbol"
            source="fleet"
            filter={['has', 'point_count']}
            layout={{
              'text-field': ['get', 'point_count_abbreviated'],
              'text-size': 13,
              'text-font': ['Open Sans Bold'],
              'text-allow-overlap': true,
            }}
            paint={{ 'text-color': c.foreground }}
          />
        )}
        <Layer
          id={HALO}
          type="circle"
          source="fleet"
          filter={['!', ['has', 'point_count']]}
          paint={{
            'circle-radius': ['+', ['get', 'size'], 7],
            'circle-color': ['get', 'colour'],
            'circle-opacity': 0.18,
            'circle-blur': 0.4,
          }}
        />
        <Layer
          id={DOTS}
          type="circle"
          source="fleet"
          filter={['!', ['has', 'point_count']]}
          paint={{
            'circle-radius': ['get', 'size'],
            'circle-color': ['get', 'colour'],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': FIXED.ink,
          }}
        />
      </GeoJSONSource>
    </Frame>
  );
}
