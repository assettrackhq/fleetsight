import type { Quality, Unit } from '@/api';
import { limits } from '@/app/limits';
import { iso, MINUTE_MS } from '@/domain/time';

/** The longest window one request takes, as the server holds it. */
export const longestPull = () => limits().pullLongestMinutes * MINUTE_MS;

/** The body a pull off a unit's card posts, shared by its footage card and the replay bar. */
export function pullBody(
  unit: Unit,
  channels: number[],
  selection: { from: number; to: number },
  online: boolean,
  quality: Quality,
) {
  return {
    vehicleId: unit.id,
    channels,
    from: iso(selection.from),
    to: iso(selection.to),
    mode: online ? ('now' as const) : ('when_online' as const),
    quality,
  };
}
