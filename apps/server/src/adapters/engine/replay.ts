// A recompute: a unit's intervals and engine states dropped from a moment on and its stored fixes
// fed again, a chunk per turn of the engine's queue so every other unit's batches go between them.
import { and, asc, eq, gte, inArray, ne, or, sql } from 'drizzle-orm';
import { rowsToMessages } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { calcState, deviceLog, interval, vehicle } from '../../db/schema.js';
import { type RunSettings, readRunSettings } from '../../domain/settings/index.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { mapLimit } from '../../infra/mapLimit.js';
import {
  feederIn,
  feedVehicle,
  lastFixBefore,
  MONITOR_TYPE,
  type Pending,
  pendingReplays,
  REPLAY,
  statesOf,
  turnedAt,
} from './feed.js';
import { fixOf } from './fixJumps.js';
import { judgeJumps, saveHeldJumps } from './heldJumps.js';
import { storedFixes } from './jobContext.js';
import { judgedOf } from './judged.js';
import { serially, unitLane } from './lanes.js';
import { holeOf, isPast, leaveHole, settleHole, startsAround } from './replayHole.js';
import { type Cuts, madeFrom, type Plan, planStart, writingFrom } from './replayStart.js';
import { forgetSpans } from './spans.js';
import { gapMs, type TripSettings, tripSettingsOf } from './tripSettings.js';
import { ZONE_MEMORY } from './zoneMemory.js';

const saved = (vehicleId: string, state: Pending | null) =>
  state
    ? db
        .update(calcState)
        .set({ state, updatedAt: turnedAt() })
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)))
    : db
        .delete(calcState)
        .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));

/**
 * One chunk of a unit's recompute, and whether there is more. The first drops the intervals the
 * recompute rewrites (`planStart`), with every state the engine holds; each feeds the next
 * `replayChunk` stored fixes and leaves in the REPLAY row where the next begins.
 * The engine keeps its states in calc_state, so a chunk resumes from what the one before left there.
 * The recompute ends at a chunk that finds no fix: it runs up to the newest one stored, including
 * fixes that arrived while it ran, since `feed` leaves a unit with a REPLAY row to it.
 *
 * Between chunks the last kept fix is the next one's prior, and a fix still held back for a jump is
 * read again at the head of the next, so the chunks keep and cut exactly what one pass would.
 *
 * Nothing before `floor` is touched: the fixes older than that may already be gone, and an interval
 * deleted for want of them could not be written again.
 *
 * A unit with a hole (`replayHole.ts`) has the first turn go past the hole's end in one transaction.
 * What made the last recompute fail may still be there, and then nothing is dropped: the turn tries
 * the next later start, and the hole stays for the next ask.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/// What the engine keeps per unit outside its intervals, by names it does not export. Both hold a
/// moment, so a recompute that kept them would read every fix as older than what they remember.
const ENGINE_MEMORIES = ['gps-harsh-fallback', ZONE_MEMORY];

/// The intervals that began at `start` or later and not before their calculator's cut, and every
/// state and memory the engine holds for the unit.
async function dropSince(
  tx: Tx,
  vehicleId: string,
  start: Date | null,
  cuts: Cuts | undefined,
): Promise<void> {
  if (start)
    await tx.delete(interval).where(
      and(
        eq(interval.vehicleId, vehicleId),
        ne(interval.type, MONITOR_TYPE),
        gte(interval.begin, start),
        cuts &&
          sql`${interval.begin} >= coalesce(
              ${JSON.stringify(cuts.open)}::jsonb ->> (${interval.type} || ':' || ${interval.partitionKey}),
              ${cuts.from})::timestamptz`,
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

type Turn = {
  unit: { id: string; ident: string; settings: TripSettings };
  floor: Date;
  now: Date;
  run: RunSettings;
};

/// Drops what the recompute rewrites and answers its row with the first chunk's place in it.
async function begin({ unit }: Turn, pending: Pending, plan: Plan): Promise<Pending> {
  const { start, cuts, memory } = plan;
  const prior = (await lastFixBefore(unit.ident, start))?.at.toISOString() ?? null;
  const next = start.toISOString();
  const begun: Pending = { ...pending, next, prior, began: next, cuts };
  await db.transaction(async (tx) => {
    await dropSince(tx, unit.id, start, cuts);
    if (memory.last)
      await tx.insert(calcState).values({ deviceKey: unit.id, name: ZONE_MEMORY, state: memory });
    /// What was dropped is gone, so a chunk that fails from here resumes rather than starts again.
    await saved(unit.id, begun);
  });
  return begun;
}

/// Feeds the chunk the row points at and answers the row for the next; nothing when no fix is left.
async function feedChunk(turn: Turn, pending: Pending): Promise<Pending | undefined> {
  const { unit, now, run } = turn;
  const { id: vehicleId, ident, settings } = unit;
  const { next = pending.from, after = false, held = false, prior: priorAt = null } = pending;
  const { cuts } = pending;
  const fixAt = async (at: string) => {
    const [stored] = rowsToMessages(await storedFixes.chunk(ident, new Date(at), false, 1));
    return stored && fixOf(stored);
  };
  const prior = priorAt ? await fixAt(priorAt) : undefined;
  const most = limits.units.replayChunk + (held ? 1 : 0);
  const rows = await storedFixes.chunk(ident, new Date(next), after, most);
  /// A held last fix is dropped here too, but the prior chunk saved its carry for live ingest.
  /// Clear it only when this recompute judged that fix: an unfinished carry is not resolved.
  if (rows.length <= (held ? 1 : 0)) {
    await db.transaction(async () => {
      await saved(vehicleId, null);
      if (!held) await saveHeldJumps([[vehicleId, undefined]]);
    });
    forgetSpans(vehicleId, 'replay');
    return undefined;
  }
  const entry = {
    vehicleId,
    organizationId: vehicleId,
    messages: rowsToMessages(rows).map((m) => ({ ...m, deviceId: vehicleId })),
  };

  // Loaded here: the ingest and alerts modules feed the engine and read it through this adapter.
  const { engineInputs } = await import('../../domain/ingest/index.js');
  const { fireTransitions } = await import('../../domain/alerts/index.js');
  /// Re-read every turn: a sensor edited while the recompute runs is what the later chunks read.
  const messages = (await engineInputs([entry], pending.ask ?? pending.from))[0]?.messages ?? [];
  const clean = judgeJumps(messages, prior, gapMs(settings));
  const kept = clean.messages.at(-1);
  const carry = clean.held !== undefined;
  const cursor = clean.held
    ? clean.held.message.timestamp.toISOString()
    : (rows.at(-1)?.timestamp ?? next);
  const further = !pending.reached || Date.parse(cursor) > Date.parse(pending.reached);
  /// The engine writes its states and intervals through `db`, so a chunk that fails part way leaves
  /// nothing of itself and the row still points at its start: the next turn feeds it again. Its
  /// firings go with it: one already written by the live feed or an earlier turn has its key.
  const feeder = cuts ? writingFrom(feederIn(run), cuts) : feederIn(run);
  const row: Pending = {
    ...pending,
    next: cursor,
    after: !carry,
    held: carry,
    prior: clean.held?.prior.at.toISOString() ?? kept?.timestamp.toISOString() ?? priorAt,
    reached: further ? cursor : pending.reached,
    failures: further ? undefined : pending.failures,
  };
  await db.transaction(async () => {
    const made = await feedVehicle({ ...entry, messages }, prior, settings, feeder);
    await fireTransitions(
      cuts ? madeFrom(made, cuts) : made,
      now,
      undefined,
      judgedOf(pending),
      undefined,
      undefined,
      run,
    );
    if (clean.held) await saveHeldJumps([[vehicleId, clean.held]]);
    await saved(vehicleId, row);
  });
  return row;
}

async function step(
  vehicleId: string,
  floor: Date,
  asking: { ask?: string },
  now: Date,
  run: RunSettings,
): Promise<boolean> {
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  asking.ask = pending?.ask;
  const unit = (
    await db
      .select({ ident: vehicle.ident, trip: vehicle.trip })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId))
  )[0];
  if (!pending || !unit?.ident) {
    if (pending) await saved(vehicleId, null);
    forgetSpans(vehicleId, 'replay');
    return false;
  }
  const one = { id: vehicleId, ident: unit.ident, settings: tripSettingsOf(unit) };
  const turn: Turn = { unit: one, floor, now, run };
  if (pending.next !== undefined) return (await feedChunk(turn, pending)) !== undefined;

  const from = Date.parse(pending.from);
  const asked = new Date(Math.max(Number.isNaN(from) ? 0 : from, floor.getTime()));
  const planFrom = (at: Date) => planStart(one, at, floor, pending.cuts, run);
  const hole = await holeOf(vehicleId);
  if (!hole) {
    const begun = await begin(turn, pending, await planFrom(asked));
    return (await feedChunk(turn, begun)) !== undefined;
  }
  let error: unknown;
  for (const at of startsAround(hole, pending, asked)) {
    try {
      const start = new Date(Math.max(at.getTime(), floor.getTime()));
      const plan = await planFrom(start);
      // note: one transaction from the start to the hole's end, long when two far apart holes were
      // joined; keep a list of holes if that shows.
      return await db.transaction(async () => {
        let row = await feedChunk(turn, await begin(turn, pending, plan));
        while (row && !isPast(hole, row)) row = await feedChunk(turn, row);
        await settleHole(vehicleId, hole, at, asked);
        return row !== undefined;
      });
    } catch (err) {
      /// The spans moved with the chunks that were rolled back.
      forgetSpans(vehicleId, 'replay');
      failed('recompute of a unit around its hole', err, { vehicleId, from: at.toISOString() });
      error = err;
    }
  }
  throw error;
}

/**
 * A unit's turn that failed, counted on the ask it ran for; one made since the turn began is left
 * alone. `replayMostFailures` failures with no chunk getting further is the data, not a passing
 * fault: the recompute is given up, said in the unit's log and the server's, and its row goes so the
 * sweeper and the live feed take the unit again. The chunk that failed starts at the row's `next`:
 * the intervals that began there or later go, every state the engine holds goes, and the trips the
 * chunks before it wrote stay. A recompute that has dropped nothing yet drops nothing here either: the
 * live feed kept the unit's states. All of it and the row go in one transaction, which leaves the
 * hole behind. The fixes stay stored, so the next ask can fill it.
 */
async function failedTurn(vehicleId: string, ask: string | undefined, err: unknown, now: Date) {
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
  const cut = pending.next;
  await db.transaction(async (tx) => {
    if (pending.began) await dropSince(tx, vehicleId, cut ? new Date(cut) : null, pending.cuts);
    await tx
      .delete(calcState)
      .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
    await leaveHole(vehicleId, cut ?? pending.from);
    await tx
      .insert(deviceLog)
      .values({ id: newId(), vehicleId, at: now, event: 'recompute.failed', detail });
  });
  forgetSpans(vehicleId, 'replay');
  failed('recompute of a unit given up', err, { vehicleId, failures });
}

/// Every recompute the batches asked for, each reaching back as far as it asked, over every fix the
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
  const kept = settings.retentionDays;
  /// A retention that reads as nothing would put the floor at `now` and drop every request unserved;
  /// the retention sweep keeps everything then, and so does the recompute.
  const floor = new Date(kept >= 1 ? now.getTime() - kept * DAY_MS : 0);
  let done = 0;
  let budget = limits.units.replayChunksPerSweep;
  let round = asked.map((row) => row.deviceKey);
  while (round.length > 0 && budget > 0) {
    const batch = round.slice(0, budget);
    budget -= batch.length;
    const outcomes = await mapLimit(batch, limits.units.replaysAtOnce, async (vehicleId) => {
      const turn: { ask?: string } = {};
      try {
        const more = await serially(unitLane(vehicleId), () =>
          step(vehicleId, floor, turn, now, settings),
        );
        return { vehicleId, outcome: more ? 'more' : 'done' };
      } catch (err) {
        await serially(unitLane(vehicleId), () => failedTurn(vehicleId, turn.ask, err, now)).catch(
          (again: unknown) => failed('a failed recompute not recorded', again, { vehicleId }),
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
