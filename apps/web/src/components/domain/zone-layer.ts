// Zones on a map: each part filled faintly and outlined in its own colour, holes left open, its
// name on one tag of that colour in its largest part. The tags are DOM markers, as the units' names are, so no glyphs need
// to come from the basemap's font server.

import { inkOn } from '@fleetsight-core/contract';
import * as maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { ZoneShape } from '@/api';
import { centreOf, polygonsOf } from '@/domain/geofence';
import { useRedraw } from './map';

export type ZoneLook = { id: string; name: string; colour: string; shape: ZoneShape };

const TAG =
  'pointer-events-none whitespace-nowrap rounded px-1 text-caption leading-4 font-medium shadow-pop';

/** The GeoJSON of a set of outlines, a feature each, coloured by its `colour` property. */
export function outlines(zones: { colour: string; shape: ZoneShape | null }[]) {
  return {
    type: 'FeatureCollection' as const,
    features: zones.flatMap(({ colour, shape }) =>
      shape
        ? [
            {
              type: 'Feature' as const,
              properties: { colour },
              geometry: { type: 'MultiPolygon' as const, coordinates: polygonsOf(shape) },
            },
          ]
        : [],
    ),
  };
}

/** A filled, outlined GeoJSON source under `id`, made on the first draw and refilled after. */
export function drawOutlines(map: maplibregl.Map, id: string, data: ReturnType<typeof outlines>) {
  const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (source) return source.setData(data);
  map.addSource(id, { type: 'geojson', data });
  map.addLayer({
    id: `${id}-fill`,
    type: 'fill',
    source: id,
    paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': 0.14 },
  });
  map.addLayer({
    id: `${id}-line`,
    type: 'line',
    source: id,
    paint: { 'line-color': ['get', 'colour'], 'line-width': 2 },
  });
}

export function useZoneLayer(map: maplibregl.Map | null, zones: ZoneLook[], id = 'zones') {
  useRedraw(map, () => map && drawOutlines(map, id, outlines(zones)), [zones]);
  const tags = useRef<maplibregl.Marker[]>([]);
  useEffect(() => {
    if (!map) return;
    tags.current = zones.map((zone) => {
      const el = document.createElement('span');
      el.className = TAG;
      el.textContent = zone.name;
      el.style.background = zone.colour;
      el.style.color = inkOn(zone.colour);
      const { lat, lon } = centreOf(zone.shape);
      const tag = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map);
      // Markers stack in document order: right after the canvas, a name sits under every unit's.
      map.getCanvas().after(el);
      return tag;
    });
    return () => {
      for (const tag of tags.current) tag.remove();
      tags.current = [];
    };
  }, [map, zones]);
}
