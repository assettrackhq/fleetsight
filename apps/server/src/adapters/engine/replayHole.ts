// The hole a recompute given up leaves in a unit's intervals, and what a later one does about it.
import { and, asc, eq, gte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState, telemetry, vehicle } from '../../db/schema.js';
import type { Cuts } from './cuts.js';
import { stampedInTime } from './heardReads.js';
import type { Thread } from './thread.js';

/**
 * Intervals are missing from `from` on, and what failed lies at or before `to`, the last fix of the
 * chunk that failed. The row does not hold the sweeper or the live feed as a REPLAY row does, and it
 * stays until a recompute from `from` or earlier has gone past `to`. Each thread has its own.
 */
export type Hole = { from: string; to: string };
const HOLES: Record<Thread, string> = { placed: 'replay-hole', heard: 'replay-hole-heard' };

const rowOf = (vehicleId: string, thread: Thread) =>
  and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, HOLES[thread]));

export async function holeOf(vehicleId: string, thread: Thread): Promise<Hole | undefined> {
  const [row] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(rowOf(vehicleId, thread));
  return row?.state as Hole | undefined;
}

const saveHole = async (vehicleId: string, thread: Thread, state: Hole) => {
  const row = { deviceKey: vehicleId, name: HOLES[thread], state };
  await db
    .insert(calcState)
    .values(row)
    .onConflictDoUpdate({ target: [calcState.deviceKey, calcState.name], set: row });
};

const earlier = (a: string, b: string) => (Date.parse(a) <= Date.parse(b) ? a : b);

/// Leaves a hole from `from` on, whose chunk failed, joined with the one already there. Only the
/// times of the chunk's messages are read, since the messages themselves may be what failed. With
/// none stored from there on nothing is missing.
export async function leaveHole(vehicleId: string, thread: Thread, from: string): Promise<void> {
  const chunk = await db
    .select({ at: telemetry.at })
    .from(telemetry)
    .innerJoin(vehicle, eq(vehicle.ident, telemetry.ident))
    .where(
      and(
        eq(vehicle.id, vehicleId),
        thread === 'placed' ? eq(telemetry.valid, true) : stampedInTime,
        gte(telemetry.at, new Date(from)),
      ),
    )
    .orderBy(asc(telemetry.at))
    .limit(limits.units.replayChunk + 1);
  const to = chunk.at(-1)?.at.toISOString();
  if (!to) return;
  const old = await holeOf(vehicleId, thread);
  await saveHole(vehicleId, thread, {
    from: old ? earlier(old.from, from) : from,
    to: old && earlier(old.to, to) === to ? old.to : to,
  });
}

/**
 * The moments to try a recompute from, best first: the hole's own, which fills it; the one asked
 * for; and what the recompute this ask interrupted was asked for, since that one has already dropped
 * intervals it must write again.
 */
export function startsAround(hole: Hole, was: Cuts | undefined, asked: Date): Date[] {
  const wanted = asked.getTime();
  const starts = [Math.min(wanted, Date.parse(hole.from)), wanted];
  if (was) starts.push(Math.max(wanted, Date.parse(was.from)));
  return [...new Set(starts)].map((at) => new Date(at));
}

/// Whether the recompute has read every fix up to the hole's end.
export const isPast = (hole: Hole, { next = '', after }: { next?: string; after?: boolean }) => {
  const [at, end] = [Date.parse(next), Date.parse(hole.to)];
  return after ? at >= end : at > end;
};

/// The hole after a recompute from `start` got past it: filled, or still there and reaching back to
/// what was asked for and could not be recomputed.
export async function settleHole(
  vehicleId: string,
  thread: Thread,
  hole: Hole,
  start: Date,
  asked: Date,
): Promise<void> {
  if (start.getTime() <= Date.parse(hole.from))
    await db.delete(calcState).where(rowOf(vehicleId, thread));
  else
    await saveHole(vehicleId, thread, { ...hole, from: earlier(hole.from, asked.toISOString()) });
}
