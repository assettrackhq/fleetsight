// The vehicle units under tracking. A matched VU file tracks its vehicle from the first day it
// holds; a person may set the day by hand, for a unit fitted before its first download.
import type { TachoUnit } from '@fleetsight-core/contract';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { tachoLock, tachoUnit, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { dayOf } from '../../reports/day.js';
import { recordSessions } from './match.js';
import type { Reading } from './read.js';

/**
 * What a matched VU file leaves beyond itself: the sessions as assignments, its company locks, and
 * the unit under tracking unless it is already. `reading` is null when the original is not there.
 */
export async function recordUnit(
  vehicleId: string,
  reading: Reading | null,
  firstDay: string | null,
  receivedAt: Date,
): Promise<void> {
  if (reading) {
    await recordSessions(vehicleId, reading.sessions);
    if (reading.locks.length > 0)
      await db
        .insert(tachoLock)
        .values(reading.locks.map((lock) => ({ id: newId(), vehicleId, ...lock })))
        .onConflictDoNothing();
  }
  await db
    .insert(tachoUnit)
    .values({ vehicleId, trackedFrom: firstDay ?? receivedAt.toISOString().slice(0, 10) })
    .onConflictDoNothing();
}

/** Undefined when there is no such vehicle. */
export async function trackUnit(
  vehicleId: string,
  raw: unknown,
): Promise<TachoUnit | { error: string } | undefined> {
  const trackedFrom = dayOf(raw)?.day;
  if (!trackedFrom) return { error: 'trackedFrom must be YYYY-MM-DD' };
  const [unit] = await db.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.id, vehicleId));
  if (!unit) return undefined;
  await db
    .insert(tachoUnit)
    .values({ vehicleId, trackedFrom })
    .onConflictDoUpdate({ target: [tachoUnit.orgId, tachoUnit.vehicleId], set: { trackedFrom } });
  return { vehicleId, trackedFrom };
}

/** False when the vehicle was not tracked. Its files and locks stay. */
export async function untrackUnit(vehicleId: string): Promise<boolean> {
  const gone = await db
    .delete(tachoUnit)
    .where(eq(tachoUnit.vehicleId, vehicleId))
    .returning({ id: tachoUnit.vehicleId });
  return gone.length > 0;
}
