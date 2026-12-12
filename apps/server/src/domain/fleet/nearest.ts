// The units closest to a point, by great-circle distance from their last fix.
import { listStatuses, type UnitStatus } from './units.js';

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

/// Great-circle kilometres between two points: the distance a map would draw, not a straight grid.
function distanceBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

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
      distanceKm: distanceBetween(lat, lon, unit.lat, unit.lon),
      position: { latitude: unit.lat, longitude: unit.lon },
      lastSeenAt: unit.lastSeenAt,
    }))
    .filter((unit) => withinKm === undefined || unit.distanceKm <= withinKm)
    .sort((left, right) => left.distanceKm - right.distanceKm)
    .map((unit) => ({ ...unit, distanceKm: Math.round(unit.distanceKm * 10) / 10 }));
}
