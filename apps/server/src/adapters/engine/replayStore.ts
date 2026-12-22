// A recompute's rows: where its reach starts, dropping what it recomputes, writing its cursors, and
// giving up on one that keeps failing.

import { and, eq, gte, inArray, lt, min, ne, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { calcState, deviceLog, interval } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import {
  MONITOR_TYPE,
  type Partitioned,
  type Pending,
  pendingReplays,
  REPLAY,
  statesOf,
  turnedAt,
} from './feed.js';
import { forgetSpans } from './spans.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/// The earliest moment something the engine wrote or holds for the unit is still open at `at`, or
/// closed so shortly before it that a fix at `at` would have kept it going: a trip a silence closed
/// while the batches inside it were still on their way rejoins them.
export async function reachBack(vehicleId: string, at: Date, still: number): Promise<Date> {
  let from = at;
  for (;;) {
    const spans = (
      await db
        .select({ begin: min(interval.begin) })
        .from(interval)
        .where(
          and(
            eq(interval.vehicleId, vehicleId),
            ne(interval.type, MONITOR_TYPE),
            lt(interval.begin, from),
            gte(interval.end, new Date(from.getTime() - still)),
          ),
        )
    )[0]?.begin;
    let earliest = spans ? spans.getTime() : from.getTime();
    for (const row of await db
      .select(columns(calcState))
      .from(calcState)
      .where(statesOf(vehicleId))) {
      for (const part of Object.values(row.state as Partitioned)) {
        const began = part.openedAt ?? part.pendingSince;
        if (began) earliest = Math.min(earliest, Date.parse(began));
      }
    }
    if (earliest >= from.getTime()) return from;
    from = new Date(earliest);
  }
}

/// Writes the row's state, or deletes the row when it is finished.
export const saved = (vehicleId: string, state: Pending | null) =>
  state
    ? db
        .update(calcState)
        .set({ state, updatedAt: turnedAt() })
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)))
    : db
        .delete(calcState)
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));

/// What the engine keeps per unit outside its intervals, by names it does not export. Both hold a
/// moment, so a recompute that kept them would read every fix as older than what they remember.
const ENGINE_MEMORIES = ['gps-harsh-fallback', 'geofence-memory'];

/// The intervals that began at `start` or later and every state and memory the engine holds for the
/// unit.
export async function dropSince(tx: Tx, vehicleId: string, start: Date | null): Promise<void> {
  if (start)
    await tx
      .delete(interval)
      .where(
        and(
          eq(interval.vehicleId, vehicleId),
          ne(interval.type, MONITOR_TYPE),
          gte(interval.begin, start),
        ),
      );
  await tx
    .delete(calcState)
    .where(
      or(
        statesOf(vehicleId),
        and(eq(calcState.deviceKey, vehicleId), inArray(calcState.name, ENGINE_MEMORIES)),
      ),
    );
}

/**
 * A unit's turn that failed, counted on the ask it ran for; one made since the turn began is left
 * alone. `replayMostFailures` failures with no chunk getting further is the data, not a passing
 * fault: the recompute is given up, said in the unit's log and the server's, and its row goes so the
 * sweeper and the live feed take the unit again. Giving up cuts from the earlier of the two cursors:
 * the intervals that began there or later go, every state the engine holds goes, and the trips the
 * chunks before it wrote stay. All of it and the row go in one transaction. The fixes stay stored,
 * so a later ask recomputes them.
 */
export async function failedTurn(
  vehicleId: string,
  ask: string | undefined,
  err: unknown,
  now: Date,
): Promise<void> {
  failed('recompute of a unit', err, { vehicleId });
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  if (!pending || pending.ask !== ask) return;
  const failures = (pending.failures ?? 0) + 1;
  if (failures < limits.units.replayMostFailures) {
    await saved(vehicleId, { ...pending, failures });
    return;
  }
  const detail = (err instanceof Error ? err.message : String(err)).slice(
    0,
    limits.text.errorExcerpt,
  );
  const cuts = [pending.next, pending.heard?.next].flatMap((one) => (one ? [Date.parse(one)] : []));
  const cut = cuts.length > 0 ? new Date(Math.min(...cuts)) : undefined;
  await db.transaction(async (tx) => {
    await dropSince(tx, vehicleId, cut ?? null);
    await tx
      .delete(calcState)
      .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
    await tx
      .insert(deviceLog)
      .values({ id: newId(), vehicleId, at: now, event: 'recompute.failed', detail });
  });
  forgetSpans(vehicleId, 'replay');
  failed('recompute of a unit given up', err, { vehicleId, failures });
}
