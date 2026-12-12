// Where a unit was at a moment of its track, and how far a played moment moves in one frame.

import type { TrackPoint } from '@/api';
import { PARKED_MS } from '@/components/domain/track-math';

export type Spot = { lat: number; lon: number; speedKmh: number; at: number };

/** The index of the last point at or before `t`, or -1 before the first. */
function before(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export const timesOf = (points: TrackPoint[]) => points.map((p) => Date.parse(p.at));

/** The unit's place at `t`, between the two positions around it; held at either end. */
export function spotAt(points: TrackPoint[], times: number[], t: number): Spot | null {
  if (points.length === 0) return null;
  const i = before(times, t);
  const a = points[Math.max(i, 0)] as TrackPoint;
  const b = points[i + 1];
  const ta = times[Math.max(i, 0)] as number;
  if (i < 0 || !b)
    return {
      lat: a.position.latitude,
      lon: a.position.longitude,
      speedKmh: i < 0 ? 0 : a.position.speed,
      at: t,
    };
  const tb = times[i + 1] as number;
  // Parked: the unit stood where it stopped until it moved again.
  if (tb - ta > PARKED_MS)
    return { lat: a.position.latitude, lon: a.position.longitude, speedKmh: 0, at: t };
  const f = tb === ta ? 0 : (t - ta) / (tb - ta);
  return {
    lat: a.position.latitude + (b.position.latitude - a.position.latitude) * f,
    lon: a.position.longitude + (b.position.longitude - a.position.longitude) * f,
    speedKmh: a.position.speed + (b.position.speed - a.position.speed) * f,
    at: t,
  };
}

/** The moment one frame later at `rate` times real time, jumping over any parking it lands in. */
export function advance(times: number[], t: number, frameMs: number, rate: number): number {
  const next = t + frameMs * rate;
  const i = before(times, next);
  const a = times[i];
  const b = times[i + 1];
  if (a !== undefined && b !== undefined && b - a > PARKED_MS) return Math.max(next, b);
  return next;
}
