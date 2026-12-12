// Who passed a place in a window, and when each came closest: the question behind most incident
// searches ("a van scraped a car on this corner around three").
import { and, between, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { telemetry, vehicle } from '../../db/schema.js';

const EARTH_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

const metresBetween = (aLat: number, aLon: number, bLat: number, bLon: number) => {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
};

export type Pass = { vehicleId: string; at: Date; metres: number; position: { speed: number } };

/**
 * Each unit's closest valid fix inside the circle, earliest pass first. The box around the circle
 * is what the database filters on, so the read is the handful of fixes near the place rather than
 * every unit's whole window; the circle itself is drawn here.
 */
export async function passesNear(
  place: { lat: number; lon: number },
  radiusM: number,
  from: Date,
  to: Date,
  units?: string[],
): Promise<Pass[]> {
  const dLat = (radiusM / EARTH_M) * (180 / Math.PI);
  const dLon = dLat / Math.max(Math.cos(rad(place.lat)), 0.01);
  const rows = await db
    .select({
      vehicleId: vehicle.id,
      at: telemetry.at,
      lat: telemetry.lat,
      lon: telemetry.lon,
      speedKmh: telemetry.speedKmh,
    })
    .from(telemetry)
    .innerJoin(vehicle, eq(vehicle.ident, telemetry.ident))
    .where(
      and(
        eq(telemetry.valid, true),
        between(telemetry.at, from, to),
        between(telemetry.lat, place.lat - dLat, place.lat + dLat),
        between(telemetry.lon, place.lon - dLon, place.lon + dLon),
        units ? inArray(vehicle.id, units) : undefined,
      ),
    );

  const best = new Map<string, Pass>();
  for (const row of rows) {
    const metres = metresBetween(place.lat, place.lon, row.lat, row.lon);
    const held = best.get(row.vehicleId);
    if (metres <= radiusM && (!held || metres < held.metres))
      best.set(row.vehicleId, {
        vehicleId: row.vehicleId,
        at: row.at,
        metres: Math.round(metres),
        position: { speed: row.speedKmh },
      });
  }
  return [...best.values()].sort((a, b) => a.at.getTime() - b.at.getTime());
}
