// A recompute: a unit's intervals and engine states dropped from a moment on and its stored messages
// fed again, a chunk per turn of the engine's queue so every other unit's batches go between them.
import { asc, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState, vehicle } from '../../db/schema.js';
import { type RunSettings, readRunSettings } from '../../domain/settings/index.js';
import { failed } from '../../infra/log.js';
import { mapLimit } from '../../infra/mapLimit.js';
import { alertsFor, isHeard } from './alerts.js';
import type { Cuts } from './cuts.js';
import { type Pending, pendingReplays, REPLAY } from './feed.js';
import { beginHeard, feedHeardChunk, planHeardTurn, type Turn } from './heardTurn.js';
import { heardPair } from './judged.js';
import { serially, unitLane } from './lanes.js';
import { beginPlaced, feedPlaced, planPlaced } from './placedTurn.js';
import { type Hole, holeOf, isPast, settleHole, startsAround } from './replayHole.js';
import { failedTurn, retentionFloor, saved } from './replayStore.js';
import { forgetReplaySpans, forgetSpans } from './spans.js';
import type { Thread } from './thread.js';
import { tripSettingsOf } from './tripSettings.js';

/// How one thread of a recompute goes, for the steps the two share.
type Way = {
  /// The moment the thread was asked for.
  from: (row: Pending) => string;
  cuts: (row: Pending) => Cuts | undefined;
  cursor: (row: Pending) => { next?: string; after?: boolean };
  /// Where the thread would start from a moment, as the step that begins it there.
  plan: (turn: Turn, row: Pending, at: Date) => Promise<(row: Pending) => Promise<Pending>>;
  feed: (turn: Turn, row: Pending) => Promise<Pending | undefined>;
};

const WAYS: Record<Thread, Way> = {
  placed: {
    from: (row) => row.from,
    cuts: (row) => row.cuts,
    cursor: (row) => row,
    plan: async (turn, row, at) => {
      const plan = await planPlaced(turn, row, at);
      return (now) => beginPlaced(turn, now, plan);
    },
    feed: feedPlaced,
  },
  heard: {
    from: (row) => row.heard?.from ?? row.from,
    cuts: (row) => row.heard?.cuts,
    cursor: (row) => row.heard ?? {},
    plan: async (turn, row, at) => {
      const plan = await planHeardTurn(turn, row, at);
      return (now) => beginHeard(turn, now, plan);
    },
    feed: (turn, row) => feedHeardChunk(turn, row),
  },
};

const askedOn = (thread: Thread, { floor }: Turn, row: Pending): Date => {
  const from = Date.parse(WAYS[thread].from(row));
  return new Date(Math.max(Number.isNaN(from) ? 0 : from, floor.getTime()));
};

/**
 * Begins a thread with a hole (`replayHole.ts`) and goes past the hole's end in one transaction.
 * What made the last recompute fail may still be there, and then nothing is dropped: the turn tries
 * the next later start, and the hole stays for the next ask.
 */
async function beginAround(
  thread: Thread,
  hole: Hole,
  turn: Turn,
  pending: Pending,
): Promise<void> {
  const { plan, feed, cuts, cursor } = WAYS[thread];
  const vehicleId = turn.unit.id;
  const asked = askedOn(thread, turn, pending);
  let error: unknown;
  for (const at of startsAround(hole, cuts(pending), asked)) {
    try {
      const begin = await plan(
        turn,
        pending,
        new Date(Math.max(at.getTime(), turn.floor.getTime())),
      );
      // note: one transaction from the start to the hole's end, long when two far apart holes were
      // joined; keep a list of holes if that shows.
      await db.transaction(async () => {
        let row = await feed(turn, await begin(pending));
        while (row && !isPast(hole, cursor(row))) row = await feed(turn, row);
        await settleHole(vehicleId, thread, hole, at, asked);
      });
      return;
    } catch (err) {
      /// The spans moved with the chunks that were rolled back.
      forgetSpans(vehicleId, thread === 'heard' ? 'heard' : 'replay');
      failed('recompute of a unit around its hole', err, { vehicleId, from: at.toISOString() });
      error = err;
    }
  }
  throw error;
}

/// Which of the row's threads have yet to begin.
function unbegun(row: Pending, hasHeard: boolean): Thread[] {
  const placed = !row.heardOnly && row.next === undefined && !row.givenUp;
  const heard = hasHeard && row.heard?.next === undefined && !row.heard?.givenUp;
  return [
    ...(placed ? (['placed'] as const) : []),
    ...(heard && (placed || row.heardOnly || row.heard?.from) ? (['heard'] as const) : []),
  ];
}

/**
 * The row with a thread that goes on after it was given up put back before its begin, when it left a
 * hole. The other thread kept the row, so the thread has a cursor, at the message that brought it
 * back, and no cuts; from that cursor alone it would never read what it gave up.
 */
async function backToHole(row: Pending, vehicleId: string): Promise<Pending> {
  const { next, cuts, heard } = row;
  const left = async (thread: Thread) => (await holeOf(vehicleId, thread)) !== undefined;
  let back = row;
  if (heard?.next && !heard.cuts && !heard.givenUp && (await left('heard')))
    back = { ...back, heard: { ...heard, from: heard.next, next: undefined, after: undefined } };
  if (next && !cuts && !row.givenUp && !row.heardOnly && (await left('placed')))
    back = { ...back, from: next, next: undefined, after: undefined };
  return back;
}

/// Where a failed turn is counted: the ask it ran for and the thread it was at.
type At = { ask?: string; thread?: Thread };

/// Begins the threads that have not. Those without a hole begin in one transaction, so neither has
/// dropped anything when the other's start cannot be found.
async function beginThreads(turn: Turn, asked: Pending, on: At): Promise<Pending | undefined> {
  const pending = await backToHole(asked, turn.unit.id);
  const waiting = unbegun(pending, turn.heard.length > 0);
  if (waiting.length === 0) return pending;
  const holes = new Map<Thread, Hole>();
  for (const thread of waiting) {
    const hole = await holeOf(turn.unit.id, thread);
    if (hole) holes.set(thread, hole);
  }
  /// The heard thread keeps the row's start as its own once the placed one has a cursor.
  let row: Pending =
    waiting.length === 2
      ? { ...pending, heard: { ...heardPair(pending), from: WAYS.heard.from(pending) } }
      : pending;
  const begins: [Thread, (row: Pending) => Promise<Pending>][] = [];
  for (const thread of waiting.filter((one) => !holes.has(one))) {
    on.thread = thread;
    begins.push([thread, await WAYS[thread].plan(turn, row, askedOn(thread, turn, row))]);
  }
  row = await db.transaction(async () => {
    let next = row;
    for (const [thread, begin] of begins) {
      on.thread = thread;
      next = await begin(next);
    }
    return next;
  });
  const [around] = waiting.filter((one) => holes.has(one));
  if (!around) return row;
  on.thread = around;
  await beginAround(around, holes.get(around) as Hole, turn, row);
  return undefined;
}

/**
 * One chunk of a unit's recompute, and whether there is more. The first drops the intervals each
 * thread rewrites (`replayStart.ts`, `heardStart.ts`), with every state the engine holds; each feeds
 * the next `replayChunk` stored messages and leaves in the REPLAY row where the next begins.
 * The engine keeps its states in calc_state, so a chunk resumes from what the one before left there.
 * A turn feeds the thread that is behind, or the other when that one has no chunk left; the row goes
 * only once neither has anything left: it runs up to the newest message stored, including those that
 * arrived while it ran, since the live feed leaves a unit with a REPLAY row to it.
 *
 * Nothing before `floor` is touched: the fixes older than that may already be gone, and an interval
 * deleted for want of them could not be written again.
 */
async function step(
  vehicleId: string,
  floor: Date,
  on: At,
  now: Date,
  run: RunSettings,
): Promise<boolean> {
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  on.ask = pending?.ask;
  on.thread = pending?.heardOnly ? 'heard' : undefined;
  const [unit] = await db
    .select({ ident: vehicle.ident, trip: vehicle.trip })
    .from(vehicle)
    .where(eq(vehicle.id, vehicleId));
  const finished = async () => {
    await saved(vehicleId, null);
    forgetReplaySpans(vehicleId);
    return false;
  };
  if (!pending || !unit?.ident) return await finished();
  const covering = await alertsFor([vehicleId]);
  const heard = (covering.get(vehicleId) ?? []).filter(isHeard);
  if (pending.heardOnly && heard.length === 0) return await finished();
  const one = { id: vehicleId, ident: unit.ident, settings: tripSettingsOf(unit) };
  const turn: Turn = { unit: one, floor, now, run, covering, heard };

  let row = await beginThreads(turn, pending, on);
  if (!row) return true;
  const hears = heard.length > 0 && !row.heard?.givenUp;
  /// A sensor alert made while the recompute ran is heard from the row's own cursor on.
  if (hears && !row.heardOnly && row.heard?.next === undefined)
    row = { ...row, heard: { ...heardPair(row), next: row.next, after: row.after ?? false } };

  /// The thread that is behind goes first, so the two stay a chunk apart: a late fix restarts both,
  /// and one left at the start would have the other wait for it there.
  const [placedAt, heardAt] = [row.next, row.heard?.next];
  const heardBehind = placedAt && heardAt && Date.parse(heardAt) < Date.parse(placedAt);
  let placedDone = false;
  for (const thread of heardBehind
    ? (['heard', 'placed'] as const)
    : (['placed', 'heard'] as const)) {
    if (thread === 'placed' ? !placedAt || row.givenUp || row.heardOnly : !hears) continue;
    on.thread = thread;
    const fed =
      thread === 'placed'
        ? await feedPlaced(turn, row)
        : await feedHeardChunk(turn, row, placedDone);
    if (fed) return true;
    /// A held fix is read again once another confirms it, so its cursor stays.
    if (thread === 'placed') placedDone = !row.held;
  }
  return await finished();
}

/// Every recompute the batches asked for, each reaching back as far as it asked, over every message the
/// install's retention keeps, one chunk per turn of the engine's queue. A round's units take their
/// chunks `replaysAtOnce` at a time, the one whose last turn or ask is oldest first, until
/// `replayChunksPerSweep` is spent, so a slow chunk or a long backlog never holds the other units
/// back and the units a sweep did not reach go first in the next; that sweep resumes each at its
/// cursor, as it does one whose turn failed. Answers how many units were finished.
export async function runReplays(now = new Date(), run?: RunSettings): Promise<number> {
  const asked = await db
    .select({ deviceKey: calcState.deviceKey })
    .from(calcState)
    .where(eq(calcState.name, REPLAY))
    .orderBy(asc(calcState.updatedAt), asc(calcState.deviceKey));
  if (asked.length === 0) return 0;
  const settings = run ?? (await readRunSettings());
  const floor = retentionFloor(now, settings);
  let done = 0;
  let budget = limits.units.replayChunksPerSweep;
  let round = asked.map((row) => row.deviceKey);
  while (round.length > 0 && budget > 0) {
    const batch = round.slice(0, budget);
    budget -= batch.length;
    const outcomes = await mapLimit(batch, limits.units.replaysAtOnce, async (vehicleId) => {
      const on: At = {};
      try {
        const more = await serially(unitLane(vehicleId), () =>
          step(vehicleId, floor, on, now, settings),
        );
        return { vehicleId, outcome: more ? 'more' : 'done' };
      } catch (err) {
        await serially(unitLane(vehicleId), () =>
          failedTurn(vehicleId, on.ask, err, now, on.thread),
        ).catch((again: unknown) =>
          failed('a failed recompute not recorded', again, { vehicleId }),
        );
        return { vehicleId, outcome: 'failed' };
      }
    });
    const more: string[] = [];
    for (const { vehicleId, outcome } of outcomes) {
      if (outcome === 'more') more.push(vehicleId);
      else if (outcome === 'done') done += 1;
    }
    round = more;
  }
  return done;
}
