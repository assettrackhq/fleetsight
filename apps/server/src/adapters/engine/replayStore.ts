// A recompute's rows: dropping what it recomputes, writing its cursors, and giving up on a thread
// that keeps failing.

import { and, eq, gte, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { type Db, db } from '../../db/client.js';
import { calcState, deviceLog, interval } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { alertSlug, alertsFor, isHeard } from './alerts.js';
import type { Cuts } from './cuts.js';
import {
  type HeardState,
  MONITOR_TYPE,
  type Pending,
  pendingReplays,
  REPLAY,
  statesOf,
  turnedAt,
} from './feed.js';
import { JUMP_STATE } from './heldJumps.js';
import { forgetHoleTry } from './holeTries.js';
import { heardPair } from './judged.js';
import { holeOf, leaveHole, timesFrom } from './replayHole.js';
import { heldEpisodes } from './replayPages.js';
import { forgetReplaySpans, forgetSpans } from './spans.js';
import type { Thread } from './thread.js';
import { ZONE_MEMORY } from './zoneMemory.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/// The oldest moment a recompute touches. A retention that reads as nothing would put it at `now` and
/// drop every request unserved; the retention sweep keeps everything then, and so does the recompute.
export const retentionFloor = (now: Date, { retentionDays }: RunSettings): Date =>
  new Date(retentionDays >= 1 ? now.getTime() - retentionDays * DAY_MS : 0);

/// Writes the row's state, or deletes the row when it is finished.
export const saved = (vehicleId: string, state: Pending | null, writer: Db | Tx = db) => {
  const run = writer as Db;
  const row = and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY));
  return state
    ? run.update(calcState).set({ state, updatedAt: turnedAt() }).where(row)
    : run.delete(calcState).where(row);
};

/// What the placed thread keeps per unit outside its intervals: two of the engine's, by names it does
/// not export, and the held jump. Each holds a moment, so a recompute that kept them would read every
/// fix as older than what they remember.
const PLACED_MEMORIES = ['gps-harsh-fallback', ZONE_MEMORY, JUMP_STATE];

/// Drops one thread's intervals that began at `start` or later and not before their calculator's cut,
/// and every state that belongs to it. Heard alerts own their own interval types and
/// `interval:<slug>` states; everything else, memories included, is the placed thread's. A null
/// `start` drops no interval, only the thread's states.
export async function dropThread(
  tx: Db | Tx,
  vehicleId: string,
  start: Date | null,
  heardIds: string[],
  thread: Thread,
  cuts?: Cuts,
): Promise<void> {
  if (thread === 'heard' && heardIds.length === 0) return;
  const heardStates = heardIds.map((id) => `interval:${id}`);
  const among = thread === 'heard' ? inArray : notInArray;
  if (start)
    await tx.delete(interval).where(
      and(
        eq(interval.vehicleId, vehicleId),
        ne(interval.type, MONITOR_TYPE),
        heardIds.length > 0 ? among(interval.type, heardIds) : undefined,
        gte(interval.begin, start),
        cuts &&
          sql`${interval.begin} >= coalesce(
              ${JSON.stringify(cuts.open)}::jsonb ->> (${interval.type} || ':' || ${interval.partitionKey}),
              ${cuts.from})::timestamptz`,
      ),
    );
  const states = and(
    statesOf(vehicleId),
    heardIds.length > 0 ? among(calcState.name, heardStates) : undefined,
  );
  const memories = and(
    eq(calcState.deviceKey, vehicleId),
    inArray(calcState.name, PLACED_MEMORIES),
  );
  await tx.delete(calcState).where(thread === 'heard' ? states : or(states, memories));
}

async function morePlaced(vehicleId: string, pending: Pending): Promise<boolean> {
  if (pending.givenUp || pending.heardOnly) return false;
  const { next = pending.from } = pending;
  const after = pending.next !== undefined && pending.after;
  return (await timesFrom(vehicleId, 'placed', { next, after }, 1)).length > 0;
}

async function moreHeard(vehicleId: string, heard: HeardState, now: Date): Promise<boolean> {
  const { givenUp, after, next = heard.from } = heard;
  if (givenUp || next === undefined) return false;
  const until = new Date(Math.max(now.getTime(), Date.now()) + limits.units.fixAhead);
  return (await timesFrom(vehicleId, 'heard', { next, after }, 1, until)).length > 0;
}

/**
 * Ends one thread, whose chunk at `next` failed, and leaves its hole. A thread that has a cursor, or
 * the cuts of the run an ask interrupted, dropped its states when it began, so those it holds are its
 * own, half made: they go, with the intervals from its cursor on. Any other never began, and the live
 * feed's states stay. An episode open in a state that goes is stored nowhere, so the hole reaches
 * back to where it began.
 */
async function endThread(
  tx: Tx,
  vehicleId: string,
  { next, from, cuts }: { next?: string; from: string; cuts?: Cuts },
  heardIds: string[],
  thread: Thread,
): Promise<void> {
  const cursor = next ?? from;
  /// A failure of the recompute itself, or the first one, says nothing of a try at this hole.
  if (thread === 'heard' && (next || !(await holeOf(vehicleId, thread)))) forgetHoleTry(vehicleId);
  if (!next && !cuts) return await leaveHole(vehicleId, thread, cursor, cursor);
  const open = (await heldEpisodes(vehicleId, cuts)).filter(
    (one) => one.part.openedAt && heardIds.includes(one.slug) === (thread === 'heard'),
  );
  const begin = Math.min(Date.parse(cursor), ...open.map((one) => one.begin));
  await dropThread(tx, vehicleId, next ? new Date(next) : null, heardIds, thread, cuts);
  await leaveHole(vehicleId, thread, cursor, new Date(begin).toISOString());
}

/**
 * A unit's turn that failed, counted on the ask it ran for; one made since the turn began is left
 * alone. `replayMostFailures` failures with no chunk getting further is the data, not a passing
 * fault: the thread that failed is given up, said in the unit's log and the server's, without cutting
 * the other's states or intervals. The row stays while the other has chunks, else goes, so the
 * sweeper and the live feed take the unit again.
 *
 * What the chunks before wrote stays, and what goes is `endThread`'s to say. All of it goes in one
 * transaction, which leaves the thread's hole behind. The messages stay stored, so the next ask can
 * fill it.
 */
export async function failedTurn(
  vehicleId: string,
  ask: string | undefined,
  err: unknown,
  now: Date,
  thread?: Thread,
): Promise<void> {
  failed('recompute of a unit', err, { vehicleId });
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  if (!pending || pending.ask !== ask) return;
  const which = thread ?? (pending.heardOnly ? 'heard' : 'placed');
  /// A begun row without a heard cursor has the heard thread at the row's own, whichever thread
  /// failed: dropping it here would end the row with messages unheard.
  const heardOwn = pending.heard?.next !== undefined || pending.heard?.from !== undefined;
  const heardNow: HeardState | undefined =
    heardOwn || (which === 'placed' && pending.next === undefined)
      ? pending.heard
      : { ...heardPair(pending), next: pending.next, after: pending.after ?? false };
  const failures = (which === 'heard' ? (heardNow?.failures ?? 0) : (pending.failures ?? 0)) + 1;
  if (failures < limits.units.replayMostFailures) {
    await saved(
      vehicleId,
      which === 'heard'
        ? { ...pending, heard: { ...heardNow, failures } }
        : { ...pending, failures },
    );
    return;
  }
  const detail = (err instanceof Error ? err.message : String(err)).slice(
    0,
    limits.text.errorExcerpt,
  );
  const covering = await alertsFor([vehicleId]);
  const heardIds = (covering.get(vehicleId) ?? []).filter(isHeard).map((row) => alertSlug(row.id));
  /// A placed thread failing before its first cursor leaves the heard thread at the row's own
  /// start.
  const starts =
    thread === 'placed' && !heardNow?.givenUp && !heardNow?.next && !heardNow?.from
      ? { ...heardPair(pending), from: pending.from }
      : heardNow;
  const otherActive =
    which === 'heard'
      ? await morePlaced(vehicleId, pending)
      : starts !== undefined && heardIds.length > 0 && (await moreHeard(vehicleId, starts, now));
  const gone = { cuts: undefined, failures: undefined, givenUp: true, holeStart: undefined };
  const left: Pending =
    which === 'heard'
      ? { ...pending, heard: { ...heardNow, from: undefined, ...gone } }
      : { ...pending, heard: starts, ...gone };
  /// A failure no thread is named for stops both, and neither has read what is left.
  const both = !thread && !pending.heardOnly && heardIds.length > 0 && !heardNow?.givenUp;
  const ends: Thread[] = both ? ['placed', 'heard'] : [which];
  const heardAt = { ...heardNow, from: heardNow?.from ?? pending.from };
  await db.transaction(async (tx) => {
    for (const one of ends)
      await endThread(tx, vehicleId, one === 'heard' ? heardAt : pending, heardIds, one);
    await saved(vehicleId, otherActive ? left : null, tx);
    await tx
      .insert(deviceLog)
      .values({ id: newId(), vehicleId, at: now, event: 'recompute.failed', detail });
  });
  if (otherActive) forgetSpans(vehicleId, which === 'heard' ? 'heard' : 'replay');
  else forgetReplaySpans(vehicleId);
  failed('recompute of a unit given up', err, { vehicleId, failures });
}
