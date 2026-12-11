// The fleet as dots on a layer, not as a view per unit: a layer redraws without React.
import { GeoJSONSource, Layer, type LngLat, type MapRef } from '@maplibre/maplibre-react-native';
import { useMemo, useRef } from 'react';
import type { Unit } from '@/api/schema';
import { UNIT_STATUS } from '@/domain/meta';
import { FIXED, toneColor, useTheme } from '@/theme';
import { Frame } from './frame';

const DOTS = 'fleet-dots';
/** An annotation on Apple's map sits on a shadow. A layer has none, so it sits on a soft ring. */
const HALO = 'fleet-halo';
/** A fingertip is wider than a dot, so a tap is answered from a box around the point. */
const REACH = 14;

const placedUnits = (units: Unit[]): Unit[] =>
  units.filter((u) => Number.isFinite(u.lat) && Number.isFinite(u.lon));

export interface FleetMapProps {
  units: Unit[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  fitLabel?: string;
}

export function FleetMap({
  units,
  selectedId,
  onSelect,
  fitLabel = 'Fit the fleet',
}: FleetMapProps) {
  const { c } = useTheme();
  const map = useRef<MapRef>(null);
  const placed = useMemo(() => placedUnits(units), [units]);

  const data = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: placed.map((unit) => ({
        type: 'Feature',
        // The colour travels as a property, so a status change repaints the layer and the tone
        // table stays the one in src/domain.
        properties: {
          id: unit.id,
          colour: toneColor(c, UNIT_STATUS[unit.status].tone),
          size: unit.id === selectedId ? 10 : 7,
        },
        geometry: { type: 'Point', coordinates: [unit.lon, unit.lat] },
      })),
    }),
    [placed, selectedId, c],
  );

  const seats = useMemo<LngLat[]>(() => placed.map((u) => [u.lon, u.lat]), [placed]);

  const pick = async ({ point }: { point: [number, number] }) => {
    if (!onSelect) return;
    const [x, y] = point;
    const found = await map.current?.queryRenderedFeatures(
      [
        [x - REACH, y - REACH],
        [x + REACH, y + REACH],
      ],
      { layers: [DOTS] },
    );
    const id = found?.[0]?.properties?.id;
    if (typeof id === 'string') onSelect(id);
  };

  return (
    <Frame mapRef={map} seats={seats} fitLabel={fitLabel} onPress={pick}>
      <GeoJSONSource id="fleet" data={data}>
        <Layer
          id={HALO}
          type="circle"
          source="fleet"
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
