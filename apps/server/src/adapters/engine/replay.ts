// A recompute: a unit's intervals and engine states dropped from a moment on and its stored fixes
// fed again, a chunk per turn of the engine's queue so every other unit's batches go between them.
import { and, asc, eq, gte, inArray, lt, min, ne, or } from 'drizzle-orm';
import { type NormalizedMessage, rowsToMessages } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { DAY_MS, SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { calcState, deviceLog, interval, vehicle } from '../../db/schema.js';
import { readSettings } from '../../domain/settings/index.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { engineContext } from './context.js';
import {
  dropJumps,
  feedVehicle,
  fixOf,
  lastFixBefore,
  MONITOR_TYPE,
  type Partitioned,
  type Pending,
  pendingReplays,
  REPLAY,
  statesOf,
  turnedAt,
} from './feed.js';
import { storedFixes } from './jobContext.js';
import { judgedOf } from './judged.js';
import { serially, unitLane } from './lanes.js';
import { forgetSpans } from './spans.js';
import { gapMs, stillMs, type TripSettings, tripSettingsOf } from './tripSettings.js';

/// The earliest moment something the engine wrote or holds for the unit is still open at `at`, or
/// closed shortly before it that a fix at `at` would have kept going: a trip a silence closed while
/// the batches inside it were still on their way rejoins them.
async function reachBack(vehicleId: string, at: Date, still: number): Promise<Date> {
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

/// The longest any calculator of the unit keeps an episode alive across a break, in ms: the trip's
/// still time or an alert's ignore-under window, the latter read off the unit's resolved profile.
async function horizonMs(vehicleId: string, settings: TripSettings): Promise<number> {
  const profile = (await engineContext.profiles('calculators', [vehicleId])).get(vehicleId);
  if (!profile) return stillMs(settings);
  let most = 0;
  for (const calculator of Object.values(profile.config))
    most = Math.max(most, calculator.behavior?.maxInactiveS ?? 0);
  return most * SECOND_MS;
}

/// The earliest fix of the kept chain reaching `at`: walks back page by page while each gap to the
/// next fix is shorter than a silence or within the horizon, stopping at a gap boundary or `floor`.
async function chainStart(
  ident: string,
  at: Date,
  floor: Date,
  gap: number,
  horizon: number,
): Promise<Date> {
  let start = at;
  let newer = at.getTime();
  let cursor = at;
  for (;;) {
    const page = await storedFixes.before(ident, cursor, limits.units.replayChunk);
    if (page.length === 0) return start;
    for (const row of page) {
      const when = Date.parse(row.timestamp);
      const spacing = newer - when;
      if (spacing >= gap && spacing > horizon) return start;
      if (when <= floor.getTime()) return floor;
      start = new Date(when);
      newer = when;
    }
    if (page.length < limits.units.replayChunk) return start;
    cursor = new Date(Date.parse(page.at(-1)?.timestamp ?? ''));
  }
}

/// Where a recompute starts to equal one over the whole history: the kept-fix chain and what the
/// engine still holds or closed within its horizon, iterated until neither reaches earlier.
async function startOf(
  vehicleId: string,
  ident: string,
  from: Date,
  floor: Date,
  settings: TripSettings,
  horizon: number,
): Promise<Date> {
  const gap = gapMs(settings);
  let start = from;
  for (;;) {
    const back = await reachBack(vehicleId, start, horizon);
    const chained = await chainStart(ident, back, floor, gap, horizon);
    const next = new Date(Math.max(Math.min(back.getTime(), chained.getTime()), floor.getTime()));
    if (next.getTime() >= start.getTime()) return start;
    start = next;
  }
}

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
 * One chunk of a unit's recompute, and whether there is more. The first drops the intervals that
 * began since the start of whatever was still open at `from`, with every state the engine holds;
 * each feeds the next `replayChunk` stored fixes and leaves in the REPLAY row where the next begins.
 * The engine keeps its states in calc_state, so a chunk resumes from what the one before left there.
 * The recompute ends at a chunk that finds no fix: it runs up to the newest one stored, including
 * fixes that arrived while it ran, since `feed` leaves a unit with a REPLAY row to it.
 *
 * Between chunks the last kept fix is the next one's prior, and a fix still held back for a jump is
 * read again at the head of the next, so the chunks keep and cut exactly what one pass would.
 *
 * Nothing before `floor` is touched: the fixes older than that may already be gone, and an interval
 * deleted for want of them could not be written again.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/// What the engine keeps per unit outside its intervals, by names it does not export. Both hold a
/// moment, so a recompute that kept them would read every fix as older than what they remember.
const ENGINE_MEMORIES = ['gps-harsh-fallback', 'geofence-memory'];

/// The intervals that began at `start` or later and every state and memory the engine holds for the
/// unit.
async function dropSince(tx: Tx, vehicleId: string, start: Date | null): Promise<void> {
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

async function step(
  vehicleId: string,
  floor: Date,
  turn: { ask?: string },
  now: Date,
): Promise<boolean> {
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  turn.ask = pending?.ask;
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
  const ident = unit.ident;
  const settings = tripSettingsOf(unit);
  const fixAt = async (at: string) => {
    const [stored] = rowsToMessages(await storedFixes.chunk(ident, new Date(at), false, 1));
    return stored && fixOf(stored);
  };

  let { next, after = false, held = false, prior: priorAt = null, began } = pending;
  const { live, liveFrom, unheard } = pending;
  if (next === undefined) {
    const asked = Date.parse(pending.from);
    const from = new Date(Math.max(Number.isNaN(asked) ? 0 : asked, floor.getTime()));
    const horizon = await horizonMs(vehicleId, settings);
    const start = await startOf(vehicleId, ident, from, floor, settings, horizon);
    await db.transaction((tx) => dropSince(tx, vehicleId, start));
    next = start.toISOString();
    priorAt = (await lastFixBefore(ident, start))?.at.toISOString() ?? null;
    /// What was dropped is gone, so a chunk that fails from here resumes rather than starts again.
    const { ask, askedAt, reached, failures } = pending;
    began = start.toISOString();
    await saved(vehicleId, {
      ...{ from: pending.from, ask, askedAt, next, prior: priorAt, reached, failures },
      ...{ began, live, liveFrom, unheard },
    });
  }
  const prior = priorAt ? await fixAt(priorAt) : undefined;
  const most = limits.units.replayChunk + (held ? 1 : 0);
  const rows = await storedFixes.chunk(ident, new Date(next), after, most);
  /// A held fix nothing follows is dropped, as one pass drops it, and the recompute is done.
  if (rows.length <= (held ? 1 : 0)) {
    await saved(vehicleId, null);
    forgetSpans(vehicleId, 'replay');
    return false;
  }
  const entry = {
    vehicleId,
    organizationId: vehicleId,
    messages: rowsToMessages(rows).map((m) => ({ ...m, deviceId: vehicleId })),
  };

  // Loaded here: the ingest and alerts modules feed the engine and read it through this adapter.
  const { engineInputs } = await import('../../domain/ingest/index.js');
  const { fireTransitions } = await import('../../domain/alerts/index.js');
  const messages = (await engineInputs([entry], pending.ask ?? pending.from))[0]?.messages ?? [];
  const kept = dropJumps(messages, prior, gapMs(settings)).at(-1);
  const tail: NormalizedMessage | undefined = messages.findLast((m) => fixOf(m));
  const keptAt = kept ? fixOf(kept)?.at.toISOString() : undefined;
  const carry = tail !== undefined && tail !== kept;
  const cursor = carry ? tail.timestamp.toISOString() : (rows.at(-1)?.timestamp ?? next);
  const further = !pending.reached || Date.parse(cursor) > Date.parse(pending.reached);
  /// The engine writes its states and intervals through `db`, so a chunk that fails part way leaves
  /// nothing of itself and the row still points at its start: the next turn feeds it again. Its
  /// firings go with it: one already written by the live feed or an earlier turn has its key.
  await db.transaction(async () => {
    await fireTransitions(
      await feedVehicle({ ...entry, messages }, prior, settings),
      now,
      undefined,
      judgedOf({ ...pending, began }),
    );
    await saved(vehicleId, {
      from: pending.from,
      ask: pending.ask,
      askedAt: pending.askedAt,
      next: cursor,
      after: !carry,
      held: carry,
      prior: keptAt ?? priorAt,
      reached: further ? cursor : pending.reached,
      failures: further ? undefined : pending.failures,
      began,
      live,
      liveFrom,
      unheard,
    });
  });
  return true;
}

/**
 * A unit's turn that failed, counted on the ask it ran for; one made since the turn began is left
 * alone. `replayMostFailures` failures with no chunk getting further is the data, not a passing
 * fault: the recompute is given up, said in the unit's log and the server's, and its row goes so the
 * sweeper and the live feed take the unit again. The chunk that failed starts at the row's `next`:
 * the intervals that began there or later go, every state the engine holds goes, and the trips the
 * chunks before it wrote stay. All of it and the row go in one transaction. The fixes stay
 * stored, so a later ask recomputes them.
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
    await dropSince(tx, vehicleId, cut ? new Date(cut) : null);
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

/// Every recompute the batches asked for, each reaching back as far as it asked, over every fix the
/// install's retention keeps, one chunk per turn of the engine's queue. The units take a chunk each
/// in turn, the one whose last turn or ask is oldest first, until `replayChunksPerSweep` is spent, so
/// a long backlog never holds the others back and the units a sweep did not reach go first in the
/// next; that sweep resumes each at its cursor, as it does one whose turn failed. Answers how many
/// units were finished.
export async function runReplays(now = new Date()): Promise<number> {
  const asked = await db
    .select({ deviceKey: calcState.deviceKey })
    .from(calcState)
    .where(eq(calcState.name, REPLAY))
    .orderBy(asc(calcState.updatedAt), asc(calcState.deviceKey));
  if (asked.length === 0) return 0;
  const kept = (await readSettings()).retentionDays;
  /// A retention that reads as nothing would put the floor at `now` and drop every request unserved;
  /// the retention sweep keeps everything then, and so does the recompute.
  const floor = new Date(kept >= 1 ? now.getTime() - kept * DAY_MS : 0);
  let done = 0;
  let budget = limits.units.replayChunksPerSweep;
  let round = asked.map((row) => row.deviceKey);
  while (round.length > 0 && budget > 0) {
    const more: string[] = [];
    for (const vehicleId of round.slice(0, budget)) {
      budget -= 1;
      const turn: { ask?: string } = {};
      try {
        if (await serially(unitLane(vehicleId), () => step(vehicleId, floor, turn, now)))
          more.push(vehicleId);
        else done += 1;
      } catch (err) {
        await serially(unitLane(vehicleId), () => failedTurn(vehicleId, turn.ask, err, now)).catch(
          (again: unknown) => failed('a failed recompute not recorded', again, { vehicleId }),
        );
      }
    }
    round = more;
  }
  return done;
}
