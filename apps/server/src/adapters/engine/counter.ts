// How far a trip went: by the unit's Mileage counter when it read sensibly at both ends, else by GPS.
import { limits } from '../../config/limits.js';

/**
 * The counter's difference, to the metre as the GPS distance is, when both ends read above zero,
 * the counter ran forward and not further than `counterGpsRatio` times GPS plus
 * `counterGpsSlackKm`; otherwise `gpsKm`.
 */
export function countedKm(start: unknown, end: unknown, gpsKm: number): number {
  if (typeof start !== 'number' || typeof end !== 'number' || start <= 0 || end <= start)
    return gpsKm;
  const km = end - start;
  const most = gpsKm * limits.trips.counterGpsRatio + limits.trips.counterGpsSlackKm;
  return km <= most ? Math.round(km * 1000) / 1000 : gpsKm;
}
