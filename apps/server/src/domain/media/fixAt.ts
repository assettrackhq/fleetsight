// Where a unit was at a moment, read from its own reports rather than from where it is now.
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { telemetry } from '../../db/schema.js';

export type Fix = { lat: number; lon: number; speedKmh: number };

/// The last valid fix at or before `at`, no older than `limits.footage.fixBefore`.
export async function fixAt(ident: string, at: Date): Promise<Fix | undefined> {
  return (
    await db
      .select({ lat: telemetry.lat, lon: telemetry.lon, speedKmh: telemetry.speedKmh })
      .from(telemetry)
      .where(
        and(
          eq(telemetry.ident, ident),
          eq(telemetry.valid, true),
          lte(telemetry.at, at),
          gte(telemetry.at, new Date(at.getTime() - limits.footage.fixBefore)),
        ),
      )
      .orderBy(desc(telemetry.at))
      .limit(1)
  )[0];
}
