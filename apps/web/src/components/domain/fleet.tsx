// The fleet as vans you can click, over its tracks; one unit's own map lives in track.tsx.
// Markers are reused and repainted in place — rebuilding them on every poll made them blink.

import * as maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef } from 'react';
import type { TrackPoint, Unit, UnitStatus, Zone } from '@/api';
import { cameraTone, UNIT_META } from '@/domain/meta';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { easeTarget, keepInView, look, showPlayed } from './fleet-played';
import { markerButton, memory, oncePerFrame } from './fleet-repaint';
import { glide } from './glide';
import { type Cursor, frame, LAYER_COLOR, useMap } from './map';
import { MapControls, MapLoading } from './map-controls';
import { useMapLook } from './map-views';
import { groupNear } from './overlap';
import { NO_TRACK, useTrackLine } from './track';
import { type Mark, useMarks, useTrackPointer } from './track-marks';
import {
  paintVehicle,
  pictureKey,
  type VehicleLook,
  vehicle,
  vehicleBottom,
  vehicleFrame,
  vehicleScale,
  vehicleTilt,
  whenVehicle,
} from './vehicle';
import { statusCue } from './vehicle-cue';
import { useZoneLayer } from './zone-layer';

/** A fix as the map takes one: longitude first. */
const seat = (p: { position: { longitude: number; latitude: number } }): [number, number] => [
  p.position.longitude,
  p.position.latitude,
];

/** Where the fleet is, dropping the units telematics has no position for yet. */
const seats = (units: Unit[]): [number, number][] =>
  units.map(seat).filter(([lon, lat]) => Number.isFinite(lat) && Number.isFinite(lon));

/** A unit on the map: its van, and its name under it. */
function unitMarker(canvas: HTMLCanvasElement) {
  const el = document.createElement('div');
  el.style.cursor = 'pointer';
  const name = document.createElement('span');
  el.append(canvas, name);
  return el;
}

const TAG =
  'pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded px-1 text-caption leading-4 font-medium shadow-pop';

/**
 * The name sits just under the van as drawn, after the dot the units list shows for its line,
 * green or grey; what the van is doing is the road and the sign beside it. The chosen unit's name
 * is the one set dark.
 */
function nameTag(el: HTMLElement, name: string, line: string, chosen: boolean, top: number) {
  const tag = el.querySelector('span');
  if (!tag) return;
  const dot = document.createElement('i');
  dot.className = 'size-1.5 shrink-0 rounded-full';
  dot.style.background = line;
  tag.replaceChildren(dot, name);
  tag.style.top = `${top + 2}px`;
  tag.className = cn(TAG, chosen ? 'bg-foreground text-background' : 'bg-card text-foreground');
}

/** Vans drawn over each other: the first one with their count, and a click zooms them apart. */
function groupMarker(map: maplibregl.Map, crowd: Unit[]) {
  const el = document.createElement('div');
  el.style.cursor = 'pointer';
  el.append(document.createElement('canvas'));
  const count = document.createElement('span');
  count.className =
    'absolute -top-1 -right-1 min-w-4 rounded-full bg-primary px-1 text-center text-micro leading-4 font-semibold text-primary-foreground tabular-nums ring-1 ring-card';
  count.textContent = String(crowd.length);
  el.append(count);
  const [first] = crowd as [Unit];
  return new maplibregl.Marker({ element: el }).setLngLat(seat(first)).addTo(map);
}

/** What a status cue draws: only the road under a trip turns and lies flat with the map's heading. */
function cueKey(status: UnitStatus, seen: VehicleLook) {
  const ground = status === 'moving' || status === 'idle';
  const turn = ground ? `${seen.heading - seen.bearing}|${vehicleTilt(seen.pitch)}` : '';
  return `${status}|${vehicleScale(seen.zoom)}|${turn}`;
}

const VIEW_KEY = 'fleet-map-view';
const NO_MARKS: Mark[] = [];
const NO_ZONES: Zone[] = [];
type View = { center: [number, number]; zoom: number };

export interface FleetMapProps {
  units: Unit[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** The day one unit has driven, or the single trip picked out of it. Empty draws nothing. */
  track?: TrackPoint[];
  /** One moment on the track, as a chart's crosshair points at it, with what was read then. */
  cursor?: Cursor | null;
  /** The track's events and stops. */
  marks?: Mark[];
  /** The pointer over the track, as the moment of the fix nearest it; a click pins that moment. */
  onTrackHover?: (at: number | null) => void;
  onTrackPick?: (at: number) => void;
  /** Pixels at the left edge that panels float over: scale bar, credits and buttons keep clear of them. */
  covered?: number;
  /** Drawn under the units, unless the layers menu has them hidden. */
  zones?: Zone[];
  className?: string;
}

export function FleetMap({
  units,
  selectedId,
  onSelect,
  track = NO_TRACK,
  cursor = null,
  marks = NO_MARKS,
  onTrackHover,
  onTrackPick,
  covered = 0,
  zones = NO_ZONES,
  className,
}: FleetMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const { map, theme, failed } = useMap(box);
  const markers = useRef(new Map<string, maplibregl.Marker>());
  const groups = useRef(new Map<string, maplibregl.Marker>());
  const pin = useRef<maplibregl.Marker | null>(null);
  const car = useRef<maplibregl.Marker | null>(null);
  /** The unit whose live marker stands aside while its played vehicle is on the map. */
  const ghost = useRef<string | null>(null);
  /** What each marker last drew, so a repaint touches only the ones whose picture or cue changed. */
  const shown = useRef({
    picture: memory<HTMLCanvasElement>(),
    tag: memory<HTMLElement>(),
    cue: memory<HTMLElement>(),
    group: memory<HTMLElement>(),
  });
  const fitted = useRef(false);
  const restored = useRef(false);
  const eased = useRef<string | null>(null);
  // Read when a track arrives, which must not refit just because a pane opened or closed.
  const cover = useRef(covered);
  cover.current = covered;

  // Coming back to the map (Back from a unit page) finds it where it was left, not refitted.
  useEffect(() => {
    if (!map) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? 'null') as View | null;
      if (saved) {
        map.jumpTo(saved);
        fitted.current = true;
        restored.current = true;
      }
    } catch {
      /* no saved view: fit to the fleet as usual */
    }
    const keep = () => {
      try {
        const c = map.getCenter();
        sessionStorage.setItem(
          VIEW_KEY,
          JSON.stringify({ center: [c.lng, c.lat], zoom: map.getZoom() } satisfies View),
        );
      } catch {
        /* storage off: the map just refits next time */
      }
    };
    map.on('moveend', keep);
    return () => {
      map.off('moveend', keep);
    };
  }, [map]);

  useEffect(() => {
    if (!map) return;
    const live = new Set<string>();

    for (const unit of units) {
      if (!Number.isFinite(unit.position.latitude) || !Number.isFinite(unit.position.longitude))
        continue;
      live.add(unit.id);
      const found = markers.current.get(unit.id);
      const el = found?.getElement() ?? unitMarker(vehicle(look(map, unit)));
      if (found) glide(found, seat(unit));
      else {
        const marker = new maplibregl.Marker({ element: el });
        markers.current.set(unit.id, marker.setLngLat(seat(unit)).addTo(map));
      }
      el.title = `${unit.name} · ${UNIT_META[unit.status].label}`;
      markerButton(el, m.parts_tip_select_unit({ name: unit.name }), () => onSelect?.(unit.id));
    }
    // Turning or tilting the map turns every van with it, so each still faces its heading;
    // zooming sizes it, and the offset keeps its wheels on the position. Vans that would draw
    // over each other stand as one group marker; the chosen one always stands on its own.
    const repaint = () => {
      // About a van's length on screen: closer than that, two pictures cover each other.
      const reach = vehicleFrame().reach * 2 * vehicleScale(map.getZoom());
      const placed = units.filter((u) => markers.current.has(u.id));
      const free = placed.filter((u) => u.id !== selectedId);
      const points = free.map((u) => ({ item: u, ...map.project(seat(u)) }));
      const crowds = groupNear(points, reach).filter((g) => g.length > 1);
      const hidden = new Set(crowds.flat().map((u) => u.id));
      for (const unit of placed) {
        const marker = markers.current.get(unit.id);
        const el = marker?.getElement();
        const canvas = el?.querySelector('canvas');
        if (!el || !canvas) continue;
        el.style.display = hidden.has(unit.id) || unit.id === ghost.current ? 'none' : '';
        if (hidden.has(unit.id)) continue;
        const seen = look(map, unit);
        if (shown.current.picture(canvas, pictureKey(seen)))
          marker?.setOffset(paintVehicle(canvas, seen));
        const line = LAYER_COLOR[theme][cameraTone(unit.connected)];
        const top = vehicleBottom(canvas);
        const chosen = unit.id === selectedId;
        if (shown.current.tag(el, `${unit.name}|${line}|${chosen}|${top}`))
          nameTag(el, unit.name, line, chosen, top);
        if (shown.current.cue(el, cueKey(unit.status, seen))) statusCue(el, unit.status, seen);
      }
      const kept = new Set<string>();
      for (const crowd of crowds) {
        const key = crowd.map((u) => u.id).join(' ');
        kept.add(key);
        const group = groups.current.get(key) ?? groupMarker(map, crowd);
        groups.current.set(key, group);
        const [first] = crowd as [Unit];
        const el = group.getElement();
        markerButton(el, m.parts_tip_zoom_group({ count: crowd.length }), () =>
          frame(map, seats(crowd), { padding: 96, maxZoom: 18, duration: 400 }),
        );
        const seen = look(map, first);
        if (shown.current.group(el, `${seat(first).join('|')}|${pictureKey(seen)}`)) {
          el.title = m.parts_text_units({ count: crowd.length });
          group.setLngLat(seat(first));
          const canvas = el.querySelector('canvas');
          if (canvas) group.setOffset(paintVehicle(canvas, seen));
        }
      }
      for (const [key, group] of groups.current) {
        if (kept.has(key)) continue;
        group.remove();
        groups.current.delete(key);
      }
    };
    repaint();
    // The map fires these several times a frame while it is dragged or eased: one repaint each.
    const frames = oncePerFrame(repaint);
    // A van drawn before its model arrives has no name offset yet: repaint when it does.
    const arrivals = [...new Set(units.map((u) => u.icon))].map((kind) => {
      let waiting = true;
      const stop = whenVehicle(kind, () => {
        if (!waiting) frames.request();
      });
      waiting = false;
      return stop;
    });
    map.on('rotate', frames.request);
    map.on('pitch', frames.request);
    map.on('zoom', frames.request);

    for (const [id, marker] of markers.current) {
      if (live.has(id)) continue;
      marker.remove();
      markers.current.delete(id);
    }

    // Fit once. After that the view belongs to whoever is panning it.
    if (!fitted.current && live.size > 0) {
      fitted.current = true;
      frame(map, seats(units), { padding: 64, maxZoom: 13 });
    }
    return () => {
      frames.cancel();
      for (const stop of arrivals) stop();
      map.off('rotate', frames.request);
      map.off('pitch', frames.request);
      map.off('zoom', frames.request);
    };
  }, [map, units, selectedId, onSelect, theme]);

  // Only a new choice moves the camera: panning while the poll refreshes must not snap back,
  // so a selected unit is eased to once, when its unit has loaded.
  useEffect(() => {
    if (!map) return;
    // The restored view already shows what was picked; easing to it would undo the restore.
    const skip = restored.current;
    restored.current = false;
    if (skip || !selectedId) {
      eased.current = skip ? (selectedId ?? null) : null;
      return;
    }
    const target = easeTarget(selectedId, units, eased.current);
    if (!target) return;
    eased.current = selectedId;
    map.easeTo({ center: seat(target), duration: 400 });
  }, [map, selectedId, units]);

  useZoneLayer(map, useMapLook().zones ? zones : NO_ZONES);
  useTrackLine(map, theme, track);
  useMarks(map, marks, covered);
  useTrackPointer(map, track, onTrackHover, onTrackPick);

  useEffect(() => {
    if (!map) return;
    showPlayed(
      map,
      { pin, car, ghost, markers },
      units.find((u) => u.id === selectedId),
      cursor,
    );
    if (cursor) keepInView(map, cursor, cover.current);
  }, [map, cursor, units, selectedId]);

  // A track that has just been asked for is the reason the map is being looked at, so it gets
  // the frame. Zooming to one dot and then to its day's line would be two camera moves.
  useEffect(() => {
    if (!map || track.length === 0) return;
    frame(map, track.map(seat), { padding: 72, duration: 400, covered: cover.current });
  }, [map, track]);

  // Asking for the fleet again is the one camera move a person makes by hand on this map; the
  // fit-once rule above leaves the view to them from then on.
  const fitFleet = useCallback(() => {
    if (map) frame(map, seats(units), { padding: 64, maxZoom: 13, duration: 400, covered });
  }, [map, units, covered]);

  return (
    <div className={cn('relative isolate size-full', className)}>
      <div ref={box} className="size-full" />
      {map ? null : <MapLoading failed={failed} />}
      <MapControls
        map={map}
        onFit={fitFleet}
        fitLabel={m.parts_tip_fit_to_view()}
        covered={covered}
        zones={zones.length > 0}
      />
    </div>
  );
}
