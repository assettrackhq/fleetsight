// Fixes a unit could not have driven between: a jump is held back until the fix after it agrees.
import { METRES_PER_KM, SECOND_MS } from '@routly/contract';
import { haversineDistance, type NormalizedMessage } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { HOUR_MS } from '../../config/time.js';

export type Fix = { at: Date; lat: number; lon: number };

/// What a jump is judged by, of a message or of a stored fix alone.
export type Placed = Pick<NormalizedMessage, 'timestamp' | 'lat' | 'lon'>;

export const fixOf = (m: Placed): Fix | undefined =>
  m.lat === null || m.lon === null ? undefined : { at: m.timestamp, lat: m.lat, lon: m.lon };

/// A silence as long as the unit's gap excuses any distance: it may have been carried, or driven
/// with no fix.
export function plausible(a: Fix, b: Fix, gap: number): boolean {
  const ms = b.at.getTime() - a.at.getTime();
  if (ms >= gap) return true;
  const km = haversineDistance(a.lat, a.lon, b.lat, b.lon) / METRES_PER_KM;
  return km <= (limits.units.jumpKmh * Math.max(ms, SECOND_MS)) / HOUR_MS;
}

/// Whether the second of two messages is kept after the first; one with no fix says nothing.
export function agree(a: Placed | undefined, b: Placed | undefined, gap: number): boolean {
  const [from, to] = [a && fixOf(a), b && fixOf(b)];
  return !from || !to || plausible(from, to, gap);
}

/**
 * The fixes without the ones that jump. A fix too far from the last kept one is held back, and kept
 * only if the next agrees with it: then the unit was really there, and the fix before was the bad
 * one. A held fix nothing follows is dropped, so one bad fix costs at most one good one.
 */
export function dropJumps<T extends Placed>(
  messages: T[],
  prior: Fix | undefined,
  gap: number,
): T[] {
  const kept: T[] = [];
  let last = prior;
  let held: T | undefined;
  for (const message of messages) {
    const here = fixOf(message);
    if (!here) continue;
    const heldAt = held && fixOf(held);
    if (!last || plausible(last, here, gap)) {
      kept.push(message);
    } else if (held && heldAt && plausible(heldAt, here, gap)) {
      kept.push(held, message);
    } else {
      held = message;
      continue;
    }
    last = here;
    held = undefined;
  }
  return kept;
}
