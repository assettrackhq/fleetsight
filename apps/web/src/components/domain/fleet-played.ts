// What the fleet map draws for a played moment: the chosen unit's van where the cursor is, and
// the pan that keeps that dot in sight.

import type * as maplibregl from 'maplibre-gl';
import type { Unit } from '@/api';
import { type Cursor, movePin } from './map';
import { paintVehicle, type VehicleLook } from './vehicle';
import { statusCue } from './vehicle-cue';
import { PAINT } from './vehicle-paint';

/** A unit's van as the map's bearing, tilt and zoom show it, facing its own heading or `heading`. */
export const look = (
  map: maplibregl.Map,
  unit: Unit,
  heading = unit.position.direction,
): VehicleLook => ({
  kind: unit.icon,
  body: PAINT[unit.color],
  heading,
  bearing: map.getBearing(),
  pitch: map.getPitch(),
  zoom: map.getZoom(),
});

/** The played vehicle: a van with no name under it, which the label beside it stands in for. */
function carPin() {
  const el = document.createElement('div');
  // The picture's square is wider than the van in it: the label starts at its edge, not past it.
  el.className = '[&>span]:!ml-0';
  el.append(document.createElement('canvas'));
  return el;
}

/** How near the map's edge, in pixels, a moving dot may come before the map follows it. */
const EDGE = 24;

/** The unit a new choice eases to once it is loaded; null while unknown or already eased. */
export function easeTarget(
  selectedId: string | null | undefined,
  units: Unit[],
  eased: string | null,
): Unit | null {
  if (!selectedId || eased === selectedId) return null;
  return units.find((u) => u.id === selectedId) ?? null;
}

/** What the played moment keeps between draws. */
export type Played = {
  pin: { current: maplibregl.Marker | null };
  car: { current: maplibregl.Marker | null };
  /** The unit whose live marker stands aside while its played vehicle is on the map. */
  ghost: { current: string | null };
  markers: { current: Map<string, maplibregl.Marker> };
};

function paintCar(map: maplibregl.Map, car: maplibregl.Marker, unit: Unit, heading?: number) {
  const el = car.getElement();
  const canvas = el.querySelector('canvas');
  const seen = look(map, unit, heading);
  if (canvas) car.setOffset(paintVehicle(canvas, seen));
  statusCue(el, 'moving', seen);
}

/** A played moment draws the chosen unit there and hides it where it is now: one car, not two. */
export function showPlayed(
  map: maplibregl.Map,
  held: Played,
  chosen: Unit | undefined,
  cursor: Cursor | null,
) {
  const drive = chosen && cursor?.heading !== undefined ? cursor : null;
  movePin(map, held.pin, drive ? null : cursor);
  const placed = movePin(map, held.car, drive, carPin);
  if (placed && chosen && drive && held.car.current) {
    paintCar(map, held.car.current, chosen, drive.heading);
  }
  const previous = held.ghost.current;
  const next = drive ? (chosen?.id ?? null) : null;
  held.ghost.current = next;
  if (previous && previous !== next) {
    const el = held.markers.current.get(previous)?.getElement();
    if (el) el.style.display = '';
  }
  const live = chosen && held.markers.current.get(chosen.id)?.getElement();
  if (live) live.style.display = drive ? 'none' : '';
}

/**
 * Under the panes counts as out of sight: a played dot is brought back into the strip beside
 * them. Panes over nearly all of the map leave no strip to keep it in; then the whole map counts.
 */
export function keepInView(map: maplibregl.Map, cursor: Cursor, covered: number) {
  const { x, y } = map.project([cursor.lon, cursor.lat]);
  const box = map.getContainer();
  const under = covered <= box.clientWidth - 160 ? covered : 0;
  const left = under + EDGE;
  const hidden = x < left || x > box.clientWidth - EDGE || y < EDGE || y > box.clientHeight - EDGE;
  if (hidden && !map.isMoving())
    map.easeTo({
      center: [cursor.lon, cursor.lat],
      offset: [under / 2, 0],
      duration: 400,
    });
}
