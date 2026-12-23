// A recompute's rows: where its reach starts, dropping what it recomputes, writing its cursors, and
// giving up on one that keeps failing.

import { and, eq, gte, inArray, lt, min, ne, notInArray, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { columns, type Db, db } from '../../db/client.js';
import { calcState, deviceLog, interval, vehicle } from '../../db/schema.js';
import { readSettings } from '../../domain/settings/index.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { alertSlug, alertsFor, isHeard } from './alerts.js';
import {
  type HeardState,
  MONITOR_TYPE,
  type Partitioned,
  type Pending,
  pendingReplays,
  REPLAY,
  statesOf,
  turnedAt,
} from './feed.js';
import { quietAt } from './heard.js';
import { storedFixes, storedMessages } from './jobContext.js';
import { heardPair } from './judged.js';
import { forgetReplaySpans, forgetSpans } from './spans.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/// The earliest moment something the engine wrote or holds for the unit is still open at `at`, or
/// closed so shortly before it that a fix at `at` would have kept it going: a trip a silence closed
/// while the batches inside it were still on their way rejoins them. Only one thread's intervals and
/// states are read: the heard alerts' in `silences`, each with its silence, or all but those. A heard
/// alert's start still pending, but quiet for longer than its silence, holds nothing: the feed drops
/// it at the next message, and reaching for it would read the unit's history since.
export async function reachBack(
  vehicleId: string,
  at: Date,
  still: number,
  thread: 'placed' | 'heard',
  silences: ReadonlyMap<string, number>,
): Promise<Date> {
  const heardIds = [...silences.keys()];
  if (thread === 'heard' && heardIds.length === 0) return at;
  const among = thread === 'heard' ? inArray : notInArray;
  let from = at;
  for (;;) {
    const closed =
      thread === 'heard'
        ? or(
            ...heardIds.map((id) =>
              and(
                eq(interval.type, id),
                gte(interval.end, new Date(from.getTime() - (silences.get(id) ?? still))),
              ),
            ),
          )
        : heardIds.length > 0
          ? and(
              notInArray(interval.type, heardIds),
              gte(interval.end, new Date(from.getTime() - still)),
            )
          : gte(interval.end, new Date(from.getTime() - still));
    const spans = (
      await db
        .select({ begin: min(interval.begin) })
        .from(interval)
        .where(
          and(
            eq(interval.vehicleId, vehicleId),
            ne(interval.type, MONITOR_TYPE),
            closed,
            lt(interval.begin, from),
          ),
        )
    )[0]?.begin;
    let earliest = spans ? spans.getTime() : from.getTime();
    for (const row of await db
      .select(columns(calcState))
      .from(calcState)
      .where(
        and(
          statesOf(vehicleId),
          heardIds.length > 0
            ? among(
                calcState.name,
                heardIds.map((id) => `interval:${id}`),
              )
            : undefined,
        ),
      )) {
      const silence = silences.get(row.name.slice('interval:'.length));
      for (const part of Object.values(row.state as Partitioned)) {
        if (silence !== undefined && !part.openedAt && quietAt(part, from, silence)) continue;
        const began = part.openedAt ?? part.pendingSince;
        if (began) earliest = Math.min(earliest, Date.parse(began));
      }
    }
    if (earliest >= from.getTime()) return from;
    from = new Date(earliest);
  }
}

/// The moment a recompute starts from `asked`, no earlier than `floor`: reaching back to what the
/// thread still has open at the ask, or closed within `still` before it.
export async function recomputeStart(
  vehicleId: string,
  asked: string,
  floor: Date,
  still: number,
  thread: 'placed' | 'heard',
  silences: ReadonlyMap<string, number>,
): Promise<Date> {
  const parsed = Date.parse(asked);
  const from = new Date(Math.max(Number.isNaN(parsed) ? 0 : parsed, floor.getTime()));
  return new Date(
    Math.max(
      (await reachBack(vehicleId, from, still, thread, silences)).getTime(),
      floor.getTime(),
    ),
  );
}

export async function retentionFloor(now: Date): Promise<Date> {
  const kept = (await readSettings()).retentionDays;
  /// A retention that reads as nothing would put the floor at `now` and drop every request unserved;
  /// the retention sweep keeps everything then, and so does the recompute.
  return new Date(kept >= 1 ? now.getTime() - kept * DAY_MS : 0);
}

/// Writes the row's state, or deletes the row when it is finished.
export const saved = (vehicleId: string, state: Pending | null, writer: Db | Tx = db) => {
  const run = writer as Db;
  return state
    ? run
        .update(calcState)
        .set({ state, updatedAt: turnedAt() })
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)))
    : run
        .delete(calcState)
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
};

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

/// Drops one thread's intervals from `cut` on and every state that belongs to it. Heard alerts own
/// their own interval types and `interval:<slug>` states; everything else, memories included, is
/// the placed thread's. A null cut drops no interval, only the thread's states.
export async function dropThread(
  tx: Tx,
  vehicleId: string,
  cut: Date | null,
  heardIds: string[],
  thread: 'placed' | 'heard',
): Promise<void> {
  const heardStates = heardIds.map((id) => `interval:${id}`);
  if (thread === 'heard') {
    if (heardIds.length === 0) return;
    if (cut)
      await tx
        .delete(interval)
        .where(
          and(
            eq(interval.vehicleId, vehicleId),
            inArray(interval.type, heardIds),
            gte(interval.begin, cut),
          ),
        );
    await tx
      .delete(calcState)
      .where(and(statesOf(vehicleId), inArray(calcState.name, heardStates)));
    return;
  }
  if (cut)
    await tx
      .delete(interval)
      .where(
        and(
          eq(interval.vehicleId, vehicleId),
          ne(interval.type, MONITOR_TYPE),
          heardIds.length > 0 ? notInArray(interval.type, heardIds) : undefined,
          gte(interval.begin, cut),
        ),
      );
  const placed =
    heardStates.length > 0
      ? and(statesOf(vehicleId), notInArray(calcState.name, heardStates))
      : statesOf(vehicleId);
  await tx
    .delete(calcState)
    .where(
      or(placed, and(eq(calcState.deviceKey, vehicleId), inArray(calcState.name, ENGINE_MEMORIES))),
    );
}

async function identOf(vehicleId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ ident: vehicle.ident })
    .from(vehicle)
    .where(eq(vehicle.id, vehicleId));
  return row?.ident;
}

async function morePlaced(pending: Pending, ident: string): Promise<boolean> {
  if (pending.givenUp || pending.heardOnly) return false;
  const next = pending.next ?? pending.from;
  const after = pending.next === undefined ? false : (pending.after ?? false);
  const rows = await storedFixes.chunk(ident, new Date(next), after, 1);
  return rows.length > 0;
}

async function moreHeard(heard: HeardState, ident: string, now: Date): Promise<boolean> {
  const next = heard.next ?? heard.from;
  if (heard.givenUp || next === undefined) return false;
  const clock = new Date(Math.max(now.getTime(), Date.now()));
  const until = new Date(clock.getTime() + limits.units.fixAhead);
  const rows = await storedMessages.chunk(ident, new Date(next), heard.after ?? false, 1, until);
  return rows.length > 0;
}

/**
 * A unit's turn that failed, counted on the ask it ran for; one made since is left alone. At
 * `replayMostFailures` the failing thread is given up without cutting the other's states or
 * intervals; the row stays while the other has chunks, else goes for the sweeper and live feed.
 * A recompute that never began keeps every interval. The fixes stay stored for a later ask.
 */
export async function failedTurn(
  vehicleId: string,
  ask: string | undefined,
  err: unknown,
  now: Date,
  thread?: 'placed' | 'heard',
): Promise<void> {
  failed('recompute of a unit', err, { vehicleId });
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  if (!pending || pending.ask !== ask) return;
  const which =
    thread === 'heard' || (thread === undefined && pending.heardOnly) ? 'heard' : 'placed';
  /// A begun row without a heard cursor has the heard thread at the row's own, whichever thread
  /// failed: dropping it here would end the row with messages unheard.
  const heardOwn = pending.heard?.next !== undefined || pending.heard?.from !== undefined;
  const heardNow: HeardState | undefined =
    heardOwn || (which === 'placed' && pending.next === undefined)
      ? pending.heard
      : { ...heardPair(pending), next: pending.next, after: pending.after ?? false };
  const failures = (which === 'heard' ? (heardNow?.failures ?? 0) : (pending.failures ?? 0)) + 1;
  if (failures < limits.units.replayMostFailures) {
    const next: Pending =
      which === 'heard'
        ? { ...pending, heard: { ...(heardNow ?? {}), failures } }
        : { ...pending, failures };
    await saved(vehicleId, next);
    return;
  }
  const detail = (err instanceof Error ? err.message : String(err)).slice(
    0,
    limits.text.errorExcerpt,
  );
  const covering = await alertsFor([vehicleId]);
  const heardIds = (covering.get(vehicleId) ?? []).filter(isHeard).map((row) => alertSlug(row.id));
  const ident = await identOf(vehicleId);
  /// A placed thread failing before its first cursor leaves the heard thread at the row's own
  /// start; a row-level failure before either thread is named goes as before.
  const placedFailed = which === 'placed' && thread === 'placed';
  const heardResume: HeardState | undefined =
    heardNow !== undefined
      ? placedFailed &&
        heardNow.next === undefined &&
        heardNow.from === undefined &&
        !heardNow.givenUp
        ? { ...heardNow, from: pending.from }
        : heardNow
      : placedFailed && !pending.givenUp
        ? { ...heardPair(pending), from: pending.from }
        : undefined;
  const otherActive =
    ident === undefined
      ? false
      : which === 'heard'
        ? await morePlaced(pending, ident)
        : heardResume && heardIds.length > 0
          ? await moreHeard(heardResume, ident, now)
          : false;
  /// Without a cursor nothing was dropped for this ask, so no interval is: `began` is an earlier
  /// ask's, and the intervals since are not written again.
  const from = which === 'heard' ? heardNow?.next : pending.next;
  const cut = from ? new Date(from) : null;
  await db.transaction(async (tx) => {
    /// Giving up one thread keeps the other thread's states and intervals in its cleanup.
    await dropThread(tx, vehicleId, cut, heardIds, which);
    if (otherActive) {
      const next: Pending =
        which === 'heard'
          ? {
              ...pending,
              heard: {
                ...(heardNow ?? {}),
                from: undefined,
                failures: undefined,
                givenUp: true,
              },
            }
          : { ...pending, heard: heardResume, failures: undefined, givenUp: true };
      await tx
        .update(calcState)
        .set({ state: next, updatedAt: turnedAt() })
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
    } else {
      await tx
        .delete(calcState)
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
    }
    await tx
      .insert(deviceLog)
      .values({ id: newId(), vehicleId, at: now, event: 'recompute.failed', detail });
  });
  if (otherActive) {
    if (which === 'heard') forgetSpans(vehicleId, 'heard');
    else forgetSpans(vehicleId, 'replay');
  } else {
    forgetReplaySpans(vehicleId);
  }
  failed('recompute of a unit given up', err, { vehicleId, failures });
}
