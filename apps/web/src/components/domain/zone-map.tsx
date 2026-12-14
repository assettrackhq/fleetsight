// The zone editor's map: the other zones as the fleet map draws them, and the one being drawn with
// a handle on each point. A click on the map places the next corner of the polygon's ring being
// drawn, or a circle's centre; a handle is dragged to move its point, and a polygon's corner is
// clicked to drop it, in any ring. The other rings' handles are faint. The outline
// follows a drag as it goes; the draft is handed back once the point is let go.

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
/** A new circle spans this share of the map's width, so it is big enough to grab at any zoom. */
const NEW_CIRCLE_SHARE = 1 / 8;
/** The radius handle sits east of the centre. */
const EAST = 90;
/** A corner of a ring other than the one being drawn; a filter, as the marker sets its own opacity. */
const FAINT = 'opacity(0.45)';

export interface ZoneMapProps {
  draft: Draft;
  colour: string;
  /** The install's other zones, for reference. */
  zones: ZoneLook[];
  onChange?: (draft: Draft) => void;
  className?: string;
}

function handle(colour: string, filled: boolean, title?: string) {
  const el = document.createElement(title ? 'button' : 'div');
  el.className = 'size-3.5 cursor-grab rounded-full';
  el.style.boxShadow = EDGE;
  el.style.background = filled ? colour : '#fff';
  el.style.border = `3px solid ${colour}`;
  if (title) {
    el.title = title;
    el.setAttribute('aria-label', title);
  }
  return el;
}

const outlineOf = (draft: Draft, colour: string) => outlines([{ colour, shape: sketchOf(draft) }]);

export function ZoneMap({ draft, colour, zones, onChange, className }: ZoneMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const { map, failed } = useMap(box);
  const latest = useRef({ draft, onChange });
  latest.current = { draft, onChange };

  useZoneLayer(map, zones);
  useRedraw(map, () => map && drawOutlines(map, DRAFT, outlineOf(draft, colour)), [draft, colour]);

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
  const drawing = editable && (draft.kind === 'polygon' || ringAt(draft).length === 0);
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
      const point = { lat: e.lngLat.lat, lon: e.lngLat.lng };
      tell?.(addPoint(now, point, roundRadius(across * NEW_CIRCLE_SHARE)));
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
    const at = (mk: maplibregl.Marker): Point => ({
      lat: mk.getLngLat().lat,
      lon: mk.getLngLat().lng,
    });
    const live = (next: Draft) => drawOutlines(map, DRAFT, outlineOf(next, colour));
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
      const middle = put(handle(colour, true), centre);
      const rim = put(handle(colour, false), edgeAt(centre, draft.radiusM));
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
    if (draft.kind === 'polygon')
      for (const ring of ringsOf(draft)) {
        const drawn = ring.part === draft.at.part && ring.hole === draft.at.hole;
        ringAt(draft, ring).forEach((p, i) => {
          const el = handle(colour, false, m.parts_button_remove_point());
          if (!drawn) el.style.filter = FAINT;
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
