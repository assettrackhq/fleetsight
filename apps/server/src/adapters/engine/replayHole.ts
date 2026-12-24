// The hole a recompute given up leaves in a unit's intervals, and what a later one does about it.
import { and, asc, eq, gte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState, telemetry, vehicle } from '../../db/schema.js';
import type { Pending } from './feed.js';

/**
 * Intervals are missing from `from` on, and what failed lies at or before `to`, the last fix of the
 * chunk that failed. The row does not hold the sweeper or the live feed as a REPLAY row does, and it
 * stays until a recompute from `from` or earlier has gone past `to`.
 */
export type Hole = { from: string; to: string };
const HOLE = 'replay-hole';

const rowOf = (vehicleId: string) =>
  and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, HOLE));

export async function holeOf(vehicleId: string): Promise<Hole | undefined> {
  const [row] = await db.select({ state: calcState.state }).from(calcState).where(rowOf(vehicleId));
  return row?.state as Hole | undefined;
}

const saveHole = async (vehicleId: string, state: Hole) => {
  const row = { deviceKey: vehicleId, name: HOLE, state };
  await db
    .insert(calcState)
    .values(row)
    .onConflictDoUpdate({ target: [calcState.deviceKey, calcState.name], set: row });
};

const earlier = (a: string, b: string) => (Date.parse(a) <= Date.parse(b) ? a : b);

/// Leaves a hole from `from` on, whose chunk failed, joined with the one already there. Only the
/// times of the chunk's fixes are read, since the fixes themselves may be what failed.
export async function leaveHole(vehicleId: string, from: string): Promise<void> {
  const chunk = await db
    .select({ at: telemetry.at })
    .from(telemetry)
    .innerJoin(vehicle, eq(vehicle.ident, telemetry.ident))
    .where(
      and(eq(vehicle.id, vehicleId), eq(telemetry.valid, true), gte(telemetry.at, new Date(from))),
    )
    .orderBy(asc(telemetry.at))
    .limit(limits.units.replayChunk + 1);
  const to = chunk.at(-1)?.at.toISOString() ?? from;
  const old = await holeOf(vehicleId);
  await saveHole(vehicleId, {
    from: old ? earlier(old.from, from) : from,
    to: old && earlier(old.to, to) === to ? old.to : to,
  });
}

/**
 * The moments to try a recompute from, best first: the hole's own, which fills it; the one asked
 * for; and what the recompute this ask interrupted was asked for, since that one has already dropped
 * intervals it must write again.
 */
export function startsAround(hole: Hole, pending: Pending, asked: Date): Date[] {
  const wanted = asked.getTime();
  const starts = [Math.min(wanted, Date.parse(hole.from)), wanted];
  if (pending.began && pending.cuts) starts.push(Math.max(wanted, Date.parse(pending.cuts.from)));
  return [...new Set(starts)].map((at) => new Date(at));
}

/// Whether the recompute has read every fix up to the hole's end.
export const isPast = (hole: Hole, { next = '', after }: Pending): boolean => {
  const [at, end] = [Date.parse(next), Date.parse(hole.to)];
  return after ? at >= end : at > end;
};

/// The hole after a recompute from `start` got past it: filled, or still there and reaching back to
/// what was asked for and could not be recomputed.
export async function settleHole(
  vehicleId: string,
  hole: Hole,
  start: Date,
  asked: Date,
): Promise<void> {
  if (start.getTime() <= Date.parse(hole.from)) await db.delete(calcState).where(rowOf(vehicleId));
  else await saveHole(vehicleId, { ...hole, from: earlier(hole.from, asked.toISOString()) });
}
