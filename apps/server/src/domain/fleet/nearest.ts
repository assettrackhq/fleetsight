// The units closest to a point, by great-circle distance from their last fix.
import { METRES_PER_KM } from '@fleetsight-core/contract';
import { haversineDistance } from 'fleet-telematics-engine';
import { listStatuses, type UnitStatus } from './units.js';

export type NearUnit = {
  id: string;
  name: string;
  plate: string;
  status: UnitStatus;
  distanceKm: number;
  position: { latitude: number; longitude: number };
  lastSeenAt: Date | null;
};

/// Nearest first, to a tenth of a kilometre. A unit at 0,0 has never sent a fix and is left out.
export async function nearestUnits(
  lat: number,
  lon: number,
  withinKm?: number,
): Promise<NearUnit[]> {
  return (await listStatuses())
    .filter(({ unit }) => !(unit.lat === 0 && unit.lon === 0))
    .map(({ unit, status }) => ({
      id: unit.id,
      name: unit.name,
      plate: unit.plate,
      status,
      distanceKm: haversineDistance(lat, lon, unit.lat, unit.lon) / METRES_PER_KM,
      position: { latitude: unit.lat, longitude: unit.lon },
      lastSeenAt: unit.lastSeenAt,
    }))
    .filter((unit) => withinKm === undefined || unit.distanceKm <= withinKm)
    .sort((left, right) => left.distanceKm - right.distanceKm)
    .map((unit) => ({ ...unit, distanceKm: Math.round(unit.distanceKm * 10) / 10 }));
}
