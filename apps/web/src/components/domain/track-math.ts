// Reading a track by place and by time: the fix nearest a point on the map, and where it stood.

import type { TrackPoint } from '@/api';
import { MINUTE_MS } from '@/domain/time';

/** A gap between two positions longer than this is parking, as the chronology's player reads it. */
export const PARKED_MS = 5 * MINUTE_MS;

/** The index of the fix nearest a place, or -1 on an empty track. */
export function nearestFix(points: TrackPoint[], lon: number, lat: number): number {
  // A degree of longitude shrinks towards the poles; without this the nearest leans north-south.
  const k = Math.cos((lat * Math.PI) / 180);
  let best = -1;
  let min = Number.POSITIVE_INFINITY;
  points.forEach((p, i) => {
    const d = ((p.position.longitude - lon) * k) ** 2 + (p.position.latitude - lat) ** 2;
    if (d < min) {
      min = d;
      best = i;
    }
  });
  return best;
}

export type Stop = { lat: number; lon: number; from: number; to: number };

/**
 * Where the unit stood for at least PARKED_MS: a run of fixes at a standstill, or a silence that
 * long between two. Stands at either end are left out: the track's start and end marks are there.
 */
export function stopsOf(points: TrackPoint[], times: number[]): Stop[] {
  const stops: Stop[] = [];
  const last = points.length - 1;
  const close = (a: number, b: number) => {
    const p = points[a];
    const from = times[a] as number;
    const to = times[b] as number;
    if (p && a > 0 && b < last && to - from >= PARKED_MS)
      stops.push({ lat: p.position.latitude, lon: p.position.longitude, from, to });
  };
  let start = -1;
  for (let i = 0; i < last; i++) {
    const a = points[i] as TrackPoint;
    const b = points[i + 1] as TrackPoint;
    const silent = (times[i + 1] as number) - (times[i] as number) > PARKED_MS;
    const standing = silent || (a.position.speed < 1 && b.position.speed < 1);
    if (standing && start < 0) start = i;
    if (!standing && start >= 0) {
      close(start, i);
      start = -1;
    }
  }
  if (start >= 0) close(start, last);
  return stops;
}

/**
 * The compass heading at `t`, along the leg of the track the unit was on then. A fix carries no
 * heading and standing still has none: there the leg it last moved along counts, or, before it
 * first moved, the first leg it will.
 */
export function headingAt(points: TrackPoint[], times: number[], t: number): number {
  const moved = (k: number) => {
    const a = points[k];
    const b = points[k + 1];
    return a &&
      b &&
      (a.position.latitude !== b.position.latitude || a.position.longitude !== b.position.longitude)
      ? ([a, b] as const)
      : null;
  };
  let i = 0;
  while (i < times.length - 1 && (times[i + 1] as number) <= t) i++;
  let k = i;
  while (k >= 0 && !moved(k)) k--;
  if (k < 0) {
    k = i + 1;
    while (k < points.length - 1 && !moved(k)) k++;
  }
  const leg = moved(k);
  if (!leg) return 0;
  const [a, b] = leg;
  const east =
    (b.position.longitude - a.position.longitude) * Math.cos((a.position.latitude * Math.PI) / 180);
  return (
    ((Math.atan2(east, b.position.latitude - a.position.latitude) * 180) / Math.PI + 360) % 360
  );
}
