// How far a trip went: by the unit's Mileage counter when it read sensibly at both ends, else by GPS.
import { METRES_PER_KM } from '@fleetsight-core/contract';
import { limits } from '../../config/limits.js';

/**
 * The counter's difference, to the metre as the GPS distance is, when both ends read above zero,
 * the counter ran forward, and its distance lies within `counterGpsRatio` of GPS either way, give or
 * take `counterGpsSlackKm`; otherwise `gpsKm`. A counter far short of GPS was read only part of the
 * way: its first or last reading came well inside the trip.
 */
export function countedKm(start: unknown, end: unknown, gpsKm: number): number {
  if (typeof start !== 'number' || typeof end !== 'number' || start <= 0 || end <= start)
    return gpsKm;
  const km = end - start;
  const { counterGpsRatio: ratio, counterGpsSlackKm: slack } = limits.trips;
  return km <= gpsKm * ratio + slack && km >= gpsKm / ratio - slack
    ? Math.round(km * METRES_PER_KM) / METRES_PER_KM
    : gpsKm;
}
