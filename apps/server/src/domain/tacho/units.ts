// The vehicle units under tracking. A matched VU file tracks its vehicle from the first day it
// holds; a person may set the day by hand, for a unit fitted before its first download.
import type { TachoUnit } from '@fleetsight/contract';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { driverAssignment, tachoLock, tachoUnit, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { dayOf } from '../../reports/day.js';
import { todayOf } from './due.js';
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
    .values({ vehicleId, trackedFrom: firstDay ?? (await todayOf(receivedAt)) })
    .onConflictDoNothing();
}

/**
 * Takes back what a VU file recorded for a vehicle it turned out not to be: its sessions and its
 * company locks. The unit stays tracked, since tracking may have been a person's choice.
 */
export async function forgetUnit(vehicleId: string, reading: Reading | null): Promise<void> {
  if (!reading) return;
  const began = reading.sessions.map((s) => s.began);
  if (began.length > 0)
    await db
      .delete(driverAssignment)
      .where(
        and(
          eq(driverAssignment.vehicleId, vehicleId),
          eq(driverAssignment.source, 'tacho'),
          inArray(driverAssignment.beganAt, began),
        ),
      );
  const lockIns = reading.locks.flatMap((lock) => (lock.lockIn ? [lock.lockIn] : []));
  if (lockIns.length > 0)
    await db
      .delete(tachoLock)
      .where(and(eq(tachoLock.vehicleId, vehicleId), inArray(tachoLock.lockIn, lockIns)));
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
