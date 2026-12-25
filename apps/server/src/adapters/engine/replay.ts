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
import { driverFeeder } from './driverEvidence.js';
import { type Feeder, feederIn, type Pending, pendingReplays, REPLAY } from './feed.js';
import { beginHeard, feedHeardChunk, planHeardTurn, type Turn } from './heardTurn.js';
import { forgetHoleTry, holeNotFilled, tryingHole } from './holeTries.js';
import { heardPair } from './judged.js';
import { serially, unitLane } from './lanes.js';
import { beginPlaced, feedPlaced, planPlaced } from './placedTurn.js';
import { type Hole, holeOf, isPast, reachBack, settleHole, startsAround } from './replayHole.js';
import { aroundHole, forgetHoleProbe, memoryStart } from './replayProbe.js';
import { failedTurn, retentionFloor, saved } from './replayStore.js';
import { forgetReplaySpans } from './spans.js';
import type { Thread } from './thread.js';
import { tripSettingsOf } from './tripSettings.js';
import { ZONE_MEMORY, type ZoneMemory } from './zoneMemory.js';

/// The common plan fields, plus the placed thread's restored zone memory.
type WayPlan = { start: Date; cuts: Cuts; memory?: ZoneMemory };

/// How one thread of a recompute goes, for the steps the two share.
type Way = {
  /// The moment the thread was asked for.
  from: (row: Pending) => string;
  cuts: (row: Pending) => Cuts | undefined;
  cursor: (row: Pending) => { next?: string; after?: boolean };
  plan: (turn: Turn, row: Pending, at: Date) => Promise<WayPlan>;
  begin: (turn: Turn, row: Pending, plan: WayPlan, dry?: Feeder) => Promise<Pending>;
  feed: (turn: Turn, row: Pending, dry?: Feeder) => Promise<Pending | undefined>;
  holeStart: (row: Pending) => string | undefined;
  /// Proves a candidate without starting its durable write yet.
  proved: (row: Pending, at: Date, requested: Date) => Pending;
};

const WAYS: Record<Thread, Way> = {
  placed: {
    from: (row) => row.from,
    cuts: (row) => row.cuts,
    cursor: (row) => row,
    plan: planPlaced,
    begin: (turn, row, plan, dry) =>
      beginPlaced(turn, row, { ...plan, memory: plan.memory ?? {} }, dry),
    feed: feedPlaced,
    holeStart: (row) => row.holeStart,
    proved: (row, at, requested) => ({
      ...row,
      from: at.toISOString(),
      holeStart: requested.toISOString(),
    }),
  },
  heard: {
    from: (row) => row.heard?.from ?? row.from,
    cuts: (row) => row.heard?.cuts,
    cursor: (row) => row.heard ?? {},
    plan: planHeardTurn,
    begin: beginHeard,
    feed: (turn, row, dry) => feedHeardChunk(turn, row, false, dry),
    holeStart: (row) => row.heard?.holeStart,
    proved: (row, at, requested) => ({
      ...row,
      heard: {
        ...heardPair(row),
        from: at.toISOString(),
        holeStart: requested.toISOString(),
      },
    }),
  },
};

const askedOn = (thread: Thread, { floor }: Turn, row: Pending): Date => {
  const from = Date.parse(WAYS[thread].from(row));
  return new Date(Math.max(Number.isNaN(from) ? 0 : from, floor.getTime()));
};

/**
 * Proves one thread can get past its hole in memory, one chunk a turn and two across all candidates.
 * Only then is its candidate saved for a normal durable recompute. No interval or state is dropped
 * while a lasting failure is tried, and the hole stays for the next ask until a real chunk passes it.
 */
async function beginAround(
  thread: Thread,
  hole: Hole,
  turn: Turn,
  pending: Pending,
): Promise<Pending | undefined> {
  const { plan, feed, begin, cuts, cursor, proved } = WAYS[thread];
  const vehicleId = turn.unit.id;
  if (thread === 'heard') await tryingHole(vehicleId, turn.heard, turn.unit.settings);
  const row = await aroundHole(
    vehicleId,
    thread,
    hole,
    startsAround(hole, cuts(pending), askedOn(thread, turn, pending)).map((requested) => ({
      requested,
      at: new Date(Math.max(requested.getTime(), turn.floor.getTime())),
    })),
    pending,
    {
      cursor,
      plan: (at) => plan(turn, pending, at),
      dry: async (planned) => {
        const feeder = await memoryStart(turn.run, vehicleId, turn.heard, thread);
        if (planned.memory?.last)
          await feeder.context.states.setBatch([
            { deviceKey: vehicleId, calculatorName: ZONE_MEMORY, state: planned.memory },
          ]);
        return { pending: await begin(turn, pending, planned, feeder), feeder };
      },
      feed: (row, feeder) => feed(turn, row, feeder),
      proved: (at, requested) => proved(pending, at, requested),
    },
  ).catch((err: unknown) => {
    if (thread === 'heard') holeNotFilled(vehicleId);
    throw err;
  });
  const start = thread === 'heard' && row.heard?.holeStart;
  if (start) {
    if (Date.parse(start) > Date.parse(hole.from)) holeNotFilled(vehicleId);
    else forgetHoleTry(vehicleId);
  }
  return row;
}

/// Which of the row's threads have yet to begin.
function unbegun(row: Pending, hasHeard: boolean): Thread[] {
  const placed = !row.heardOnly && row.next === undefined && !row.givenUp && !row.holeStart;
  const heard =
    hasHeard && row.heard?.next === undefined && !row.heard?.givenUp && !row.heard?.holeStart;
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
  if (heard?.next && !heard.cuts && !heard.givenUp && !heard.holeStart && (await left('heard')))
    back = { ...back, heard: { ...heard, from: heard.next, next: undefined, after: undefined } };
  if (next && !cuts && !row.givenUp && !row.holeStart && !row.heardOnly && (await left('placed')))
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
  /// The marker also lives until the durable cursor settles the hole; only an active proof starts.
  const proved = (['placed', 'heard'] as const).filter(
    (one) =>
      WAYS[one].holeStart(pending) &&
      WAYS[one].cursor(pending).next === undefined &&
      (one === 'placed'
        ? !pending.heardOnly && !pending.givenUp
        : turn.heard.length > 0 && !pending.heard?.givenUp),
  );
  if (waiting.length === 0 && proved.length === 0) return pending;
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
  const begins: [Thread, WayPlan][] = [];
  for (const thread of [...proved, ...waiting.filter((one) => !holes.has(one))]) {
    on.thread = thread;
    begins.push([thread, await WAYS[thread].plan(turn, row, askedOn(thread, turn, row))]);
  }
  row = await db.transaction(async () => {
    let next = row;
    for (const [thread, plan] of begins) {
      on.thread = thread;
      next = await WAYS[thread].begin(turn, next, plan);
    }
    return next;
  });
  const [around] = waiting.filter((one) => holes.has(one));
  if (!around) return row;
  on.thread = around;
  /// Keep the other thread's unrealized start while this one's memory probe spans several turns.
  await saved(turn.unit.id, row);
  const preparing = await beginAround(around, holes.get(around) as Hole, turn, row);
  if (preparing)
    await db.transaction(async () => {
      /// `proved` moves the row on to the start that worked, so the hole takes over what was asked for.
      if (WAYS[around].holeStart(preparing))
        await reachBack(turn.unit.id, around, askedOn(around, turn, row));
      await saved(turn.unit.id, preparing);
    });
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
    forgetHoleProbe(vehicleId);
    forgetReplaySpans(vehicleId);
    return false;
  };
  if (!pending || !unit?.ident) return await finished();
  const covering = await alertsFor([vehicleId]);
  const heard = (covering.get(vehicleId) ?? []).filter(isHeard);
  if (pending.heardOnly && heard.length === 0) return await finished();
  const one = { id: vehicleId, ident: unit.ident, settings: tripSettingsOf(unit) };
  const turn: Turn = {
    unit: one,
    floor,
    now,
    run,
    covering,
    heard,
    drivers: await driverFeeder(feederIn(run), covering),
  };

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
    /// Settling follows the real recompute, not the memory proof that permitted it to start.
    const holeStart = WAYS[thread].holeStart(row);
    const hole = holeStart && (await holeOf(vehicleId, thread));
    if (holeStart && hole && (!fed || isPast(hole, WAYS[thread].cursor(fed))))
      await settleHole(vehicleId, thread, hole, new Date(holeStart));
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
        forgetHoleProbe(vehicleId);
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
