// A unit's track on its own map: the line, a part of it drawn over the rest, marks, and a moving
// point that can keep itself in view while it plays.

import type * as maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef } from 'react';
import type { TrackPoint, Zone } from '@/api';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { type Cursor, frame, LAYER_COLOR, movePin, type Theme, useMap, useRedraw } from './map';
import { MapControls, MapLoading } from './map-controls';
import { useMapLook } from './map-views';
import {
  type Dot,
  type Line,
  type LinePoint,
  useDots,
  useLines,
  useLinesPointer,
} from './track-lines';
import { type Mark, useMarks, useTrackEnds } from './track-marks';
import { useZoneLayer } from './zone-layer';

export type { Dot, Line, LinePoint, Mark };

/** A stable empty default: a new array every render would refire the draw on every poll. */
export const NO_TRACK: TrackPoint[] = [];
const NO_LINES: Line[] = [];

/** What this map is about: the picked part when there is one, else the whole track and its marks. */
const spots = (
  points: TrackPoint[],
  focus: TrackPoint[],
  marks: Mark[],
  lines: Line[] = NO_LINES,
): [number, number][] =>
  focus.length > 0
    ? focus.map((p) => [p.position.longitude, p.position.latitude])
    : [
        ...[points, ...lines.map((l) => l.points)].flatMap((list) =>
          list.map((p) => [p.position.longitude, p.position.latitude] as [number, number]),
        ),
        ...marks.map((m) => [m.lon, m.lat] as [number, number]),
      ];

/**
 * One source and two layers for a line, redrawn in place, with its start and end marked. Both maps
 * draw the same thing — the fleet map and the unit map — so the layer ids are shared on purpose.
 */
export function useTrackLine(
  map: maplibregl.Map | null,
  theme: Theme,
  points: TrackPoint[],
  {
    id = 'track',
    muted = false,
    ends = true,
  }: { id?: string; muted?: boolean; ends?: boolean } = {},
) {
  useTrackEnds(map, points, ends);
  useRedraw(map, () => {
    if (!map) return;
    const line = {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'LineString' as const,
        coordinates: points.map(
          (p) => [p.position.longitude, p.position.latitude] as [number, number],
        ),
      },
    };
    const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
    if (source) {
      source.setData(line);
      map.setPaintProperty(`${id}-line`, 'line-opacity', muted ? 0.35 : 1);
      return;
    }
    map.addSource(id, { type: 'geojson', data: line });
    map.addLayer({
      id: `${id}-casing`,
      type: 'line',
      source: id,
      paint: { 'line-color': LAYER_COLOR[theme].neutral, 'line-width': 6, 'line-opacity': 0.25 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: `${id}-line`,
      type: 'line',
      source: id,
      paint: {
        'line-color': LAYER_COLOR[theme].accent,
        'line-width': 3,
        'line-opacity': muted ? 0.35 : 1,
      },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    // Wider than the line and unseen, so a pointer finds the track without a pixel hunt.
    map.addLayer({
      id: `${id}-hit`,
      type: 'line',
      source: id,
      paint: { 'line-color': LAYER_COLOR[theme].neutral, 'line-width': 18, 'line-opacity': 0 },
    });
  }, [points, theme, muted]);
}

export interface TrackMapProps {
  points: TrackPoint[];
  /** A part of the track drawn over it, such as one trip of the day; the map fits to it. */
  focus?: TrackPoint[];
  marks?: Mark[];
  /** A moving point, such as where the unit was at the video's current second; never refits. */
  cursor?: Cursor | null;
  /** More tracks than the one, each in its own hue, as several units played on one clock. */
  lines?: Line[];
  /** A dot per unit on `lines`, moved in place. */
  dots?: Dot[];
  /** The pointer over one of `lines`, as the fix nearest it; a click picks that fix. */
  onLineHover?: (point: LinePoint | null) => void;
  onLinePick?: (point: LinePoint) => void;
  /** Keep the moving point in view, panning when it nears the edge. */
  follow?: boolean;
  /** A person dragged the map, which is the sign to stop following. */
  onPan?: () => void;
  /** Drawn under the track, unless the layers menu has them hidden. */
  zones?: Zone[];
  className?: string;
}

const NO_MARKS: Mark[] = [];
const NO_DOTS: Dot[] = [];
const NO_ZONES: Zone[] = [];

export function TrackMap({
  points,
  focus = NO_TRACK,
  marks = NO_MARKS,
  lines = NO_LINES,
  dots = NO_DOTS,
  onLineHover,
  onLinePick,
  cursor = null,
  follow = false,
  onPan,
  zones = NO_ZONES,
  className,
}: TrackMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const { map, theme, failed } = useMap(box);
  const pin = useRef<maplibregl.Marker | null>(null);

  useEffect(() => {
    if (!map) return;
    if (!movePin(map, pin, cursor) || !cursor || !follow) return;
    const b = map.getBounds();
    const insetLon = (b.getEast() - b.getWest()) * 0.15;
    const insetLat = (b.getNorth() - b.getSouth()) * 0.15;
    const near =
      cursor.lon < b.getWest() + insetLon ||
      cursor.lon > b.getEast() - insetLon ||
      cursor.lat < b.getSouth() + insetLat ||
      cursor.lat > b.getNorth() - insetLat;
    if (near) map.easeTo({ center: [cursor.lon, cursor.lat], duration: 300 });
  }, [map, cursor, follow]);

  useEffect(() => {
    if (!map || !onPan) return;
    map.on('dragstart', onPan);
    return () => {
      map.off('dragstart', onPan);
    };
  }, [map, onPan]);

  const markSeats = marks.map((m) => `${m.lat},${m.lon}`).join(';');

  useZoneLayer(map, useMapLook().zones ? zones : NO_ZONES);
  // The picked part's ends are the ones asked about; the whole track's would only crowd them.
  useTrackLine(map, theme, points, { muted: focus.length > 0, ends: focus.length === 0 });
  useTrackLine(map, theme, focus, { id: 'focus' });
  useLines(map, theme, lines);
  useMarks(map, marks);
  useDots(map, dots);
  useLinesPointer(map, lines, onLineHover, onLinePick);

  // A mark that only changed its colour, such as the one now open, must not move the camera.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refit on where the marks are, not on the marks
  useEffect(() => {
    if (map) frame(map, spots(points, focus, marks, lines), { padding: 48 });
  }, [map, points, focus, markSeats, lines]);

  const refit = useCallback(() => {
    if (map) frame(map, spots(points, focus, marks, lines), { padding: 48, duration: 400 });
  }, [map, points, focus, marks, lines]);

  // A pane opening or closing beside the map changes its size, and what was framed for the old
  // size leaves the track and its marks off screen; the newest places are framed again.
  const seats = useRef<[number, number][]>([]);
  seats.current = spots(points, focus, marks, lines);
  useEffect(() => {
    const el = box.current;
    if (!map || !el) return;
    let size = `${el.clientWidth}x${el.clientHeight}`;
    const watch = new ResizeObserver(() => {
      const now = `${el.clientWidth}x${el.clientHeight}`;
      if (now === size || el.clientWidth === 0) return;
      size = now;
      map.resize();
      frame(map, seats.current, { padding: 48 });
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [map]);

  return (
    <div className={cn('relative size-full', className)}>
      <div ref={box} className="size-full" />
      {map ? null : <MapLoading failed={failed} />}
      <MapControls
        map={map}
        onFit={refit}
        fitLabel={m.parts_tip_fit_to_view()}
        zones={zones.length > 0}
      />
    </div>
  );
}
