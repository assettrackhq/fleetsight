// The hole a recompute given up leaves in a unit's intervals, and what a later one does about it.
import { and, asc, eq, gt, gte, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState, telemetry, vehicle } from '../../db/schema.js';
import type { Cuts } from './cuts.js';
import { stampedInTime } from './heardReads.js';
import type { Thread } from './thread.js';

/**
 * Intervals are missing from `from` on, where the chunk that failed starts or an episode open there
 * began, and what failed lies at or before `to`, the last fix of that chunk. The row does not hold the sweeper or the live feed as a REPLAY row does, and it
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

/// The times of the next `most` messages a thread reads from a cursor on. Giving a thread up reads
/// nothing else of a message, since the messages themselves may be what failed.
export async function timesFrom(
  vehicleId: string,
  thread: Thread,
  { next, after }: { next: string; after?: boolean },
  most: number,
  until?: Date,
): Promise<Date[]> {
  const from = new Date(next);
  const rows = await db
    .select({ at: telemetry.at })
    .from(telemetry)
    .innerJoin(vehicle, eq(vehicle.ident, telemetry.ident))
    .where(
      and(
        eq(vehicle.id, vehicleId),
        thread === 'placed' ? eq(telemetry.valid, true) : stampedInTime,
        after ? gt(telemetry.at, from) : gte(telemetry.at, from),
        until && lte(telemetry.at, until),
      ),
    )
    .orderBy(asc(telemetry.at))
    .limit(most);
  return rows.map((row) => row.at);
}

/// Leaves a hole over the chunk that failed at `cursor`, reaching back to `from`, joined with the one
/// already there. With nothing stored from the cursor on and nothing lost before it, none is left.
export async function leaveHole(
  vehicleId: string,
  thread: Thread,
  cursor: string,
  from: string,
): Promise<void> {
  const chunk = await timesFrom(vehicleId, thread, { next: cursor }, limits.units.replayChunk + 1);
  const to = chunk.at(-1)?.toISOString() ?? (from === cursor ? undefined : cursor);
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

/// Reaches a hole back to a moment asked for before it, so whatever fills the hole starts there.
export async function reachBack(vehicleId: string, thread: Thread, asked: Date): Promise<void> {
  const hole = await holeOf(vehicleId, thread);
  if (hole && asked.getTime() < Date.parse(hole.from))
    await saveHole(vehicleId, thread, { ...hole, from: asked.toISOString() });
}

/// Removes the hole once a recompute from its beginning or earlier got past it. One from a later start
/// leaves it for the next ask.
export async function settleHole(
  vehicleId: string,
  thread: Thread,
  hole: Hole,
  start: Date,
): Promise<void> {
  if (start.getTime() <= Date.parse(hole.from))
    await db.delete(calcState).where(rowOf(vehicleId, thread));
}
