// The zone editor's map: the other zones as the fleet map draws them, and the one being drawn with
// a handle on each point. A click on the map places the next point of the line, the next corner of
// the polygon's ring being drawn, or a circle's centre; a click inside another area or hole of the
// polygon picks that ring instead. Only the picked ring has handles: one is dragged to move its
// point and clicked to drop it, as a line's are. The outline follows a drag as it goes; the draft
// is handed back once the point is let go.

import { unwrapped } from '@routly/contract/plain';
import * as maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import {
  addPoint,
  cornersOf,
  type Draft,
  dropPoint,
  metresBetween,
  movePoint,
  offset,
  type Point,
  ringAt,
  ringsOf,
  ringUnder,
  roundRadius,
  sketchOf,
  toShape,
} from '@/domain/geofence';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { EDGE, frame, useMap, useRedraw } from './map';
import { MapControls, MapLoading } from './map-controls';
import { drawOutlines, outlines, useZoneLayer, type ZoneLook } from './zone-layer';

const DRAFT = 'zone-draft';
const PICKED = 'zone-draft-picked';
/** A new circle spans this share of the map's width, so it is big enough to grab at any zoom. */
const NEW_CIRCLE_SHARE = 1 / 8;
/** The radius handle sits east of the centre. */
const EAST = 90;

export interface ZoneMapProps {
  draft: Draft;
  colour: string;
  /** The install's other zones, for reference. */
  zones: ZoneLook[];
  onChange?: (draft: Draft) => void;
  className?: string;
}

function handle(colour: string, filled: boolean, label: string, tooltip = false) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'size-3.5 cursor-grab appearance-none rounded-full p-0';
  el.style.boxShadow = EDGE;
  el.style.background = filled ? colour : 'var(--knob)';
  el.style.border = `3px solid ${colour}`;
  el.setAttribute('aria-label', label);
  if (tooltip) el.title = label;
  return el;
}

const outlineOf = (draft: Draft, colour: string) => outlines([{ colour, shape: sketchOf(draft) }]);

/** The ring being edited, closed, when a polygon has more than one: a stronger stroke over it. */
function drawPicked(map: maplibregl.Map, draft: Draft, colour: string) {
  const ring = ringAt(draft);
  const shown = draft.kind === 'polygon' && ringsOf(draft).length > 1 && ring.length > 1;
  const coordinates = unwrapped([...ring, ...ring.slice(0, 1)]).map((p) => [p.lon, p.lat]);
  const data = {
    type: 'FeatureCollection' as const,
    features: shown
      ? [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'LineString' as const, coordinates },
          },
        ]
      : [],
  };
  const source = map.getSource(PICKED) as maplibregl.GeoJSONSource | undefined;
  if (source) source.setData(data);
  else {
    map.addSource(PICKED, { type: 'geojson', data });
    map.addLayer({ id: PICKED, type: 'line', source: PICKED, paint: { 'line-width': 4 } });
  }
  map.setPaintProperty(PICKED, 'line-color', colour);
}

export function ZoneMap({ draft, colour, zones, onChange, className }: ZoneMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const { map, failed } = useMap(box);
  const latest = useRef({ draft, onChange });
  latest.current = { draft, onChange };

  useZoneLayer(map, zones);
  useRedraw(map, () => {
    if (!map) return;
    drawOutlines(map, DRAFT, outlineOf(draft, colour));
    drawPicked(map, draft, colour);
  }, [draft, colour]);

  // The frame is set once, on what the editor opened with.
  const opened = useRef({ shape: toShape(draft), zones });
  useEffect(() => {
    if (!map) return;
    const { shape } = opened.current;
    const seats = shape
      ? cornersOf(shape)
      : opened.current.zones.flatMap((z) => cornersOf(z.shape));
    frame(map, seats, { padding: 72, maxZoom: 16 });
  }, [map]);

  const editable = Boolean(onChange);
  const drawing = editable && (draft.kind !== 'circle' || ringAt(draft).length === 0);
  useEffect(() => {
    if (!map) return;
    map.getCanvas().style.cursor = drawing ? 'crosshair' : '';
    if (!drawing) return;
    const click = (e: maplibregl.MapMouseEvent) => {
      // Marker clicks bubble through the canvas container; only the canvas itself places a point.
      if (e.originalEvent.target !== map.getCanvas()) return;
      const { draft: now, onChange: tell } = latest.current;
      const bounds = map.getBounds();
      const across = metresBetween(
        { lat: bounds.getCenter().lat, lon: bounds.getWest() },
        { lat: bounds.getCenter().lat, lon: bounds.getEast() },
      );
      const clicked = e.lngLat.wrap();
      const point = { lat: clicked.lat, lon: clicked.lng };
      const other = now.kind === 'polygon' ? ringUnder(now, point) : null;
      tell?.(
        other
          ? { ...now, at: other }
          : addPoint(now, point, roundRadius(across * NEW_CIRCLE_SHARE)),
      );
    };
    map.on('click', click);
    return () => {
      map.off('click', click);
      map.getCanvas().style.cursor = '';
    };
  }, [map, drawing]);

  // Handles are rebuilt on each change of the draft: a drag moves its own and redraws the outline
  // in place, and the change it hands back on release is what rebuilds them.
  useEffect(() => {
    if (!map || !editable) return;
    const onChange = (next: Draft) => latest.current.onChange?.(next);
    const at = (mk: maplibregl.Marker): Point => {
      const { lat, lng } = mk.getLngLat().wrap();
      return { lat, lon: lng };
    };
    const live = (next: Draft) => {
      drawOutlines(map, DRAFT, outlineOf(next, colour));
      drawPicked(map, next, colour);
    };
    const made: maplibregl.Marker[] = [];
    const put = (el: HTMLElement, p: Point) => {
      const mk = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([p.lon, p.lat])
        .addTo(map);
      made.push(mk);
      return mk;
    };
    const [centre] = ringAt(draft);
    if (draft.kind === 'circle' && centre) {
      const edgeAt = (c: Point, r: number) => offset(c, r, EAST);
      const middle = put(handle(colour, true, m.objects_tip_circle_centre()), centre);
      const rim = put(
        handle(colour, false, m.objects_tip_circle_radius()),
        edgeAt(centre, draft.radiusM),
      );
      const moved = () => ({ ...draft, parts: [{ points: [at(middle)], holes: [] }] });
      const sized = () => ({ ...draft, radiusM: roundRadius(metresBetween(centre, at(rim))) });
      middle.on('drag', () => {
        rim.setLngLat([
          edgeAt(at(middle), draft.radiusM).lon,
          edgeAt(at(middle), draft.radiusM).lat,
        ]);
        live(moved());
      });
      middle.on('dragend', () => onChange(moved()));
      rim.on('drag', () => live(sized()));
      rim.on('dragend', () => onChange(sized()));
    }
    if (draft.kind !== 'circle') {
      const ring = draft.at;
      ringAt(draft, ring).forEach((p, i) => {
        const el = handle(colour, false, m.parts_button_remove_point(), true);
        const mk = put(el, p);
        let dragged = false;
        mk.on('dragstart', () => {
          dragged = true;
        });
        mk.on('drag', () => live(movePoint(draft, ring, i, at(mk))));
        mk.on('dragend', () => onChange(movePoint(draft, ring, i, at(mk))));
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!dragged) onChange(dropPoint(draft, ring, i));
          dragged = false;
        });
      });
    }
    return () => {
      for (const mk of made) mk.remove();
    };
  }, [map, draft, colour, editable]);

  return (
    <div className={cn('relative isolate size-full', className)}>
      <div ref={box} className="size-full" />
      {map ? null : <MapLoading failed={failed} />}
      <MapControls map={map} />
    </div>
  );
}
