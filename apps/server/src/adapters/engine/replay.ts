// A recompute: a unit's intervals and engine states dropped from a moment on and its stored fixes
// fed again, a chunk per turn of the engine's queue so every other unit's batches go between them.
import { asc, eq } from 'drizzle-orm';
import { type NormalizedMessage, rowsToMessages } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { calcState, vehicle } from '../../db/schema.js';
import { readSettings } from '../../domain/settings/index.js';
import { failed } from '../../infra/log.js';
import { alertSlug, alertsFor, isHeard } from './alerts.js';
import {
  DB_FEEDER,
  dropJumps,
  feedVehicle,
  fixOf,
  type HeardState,
  lastFixBefore,
  pendingReplays,
  REPLAY,
  serially,
} from './feed.js';
import { lastMessageBefore, storedFixes, storedMessages } from './jobContext.js';
import { heardPair, judgedOf } from './judged.js';
import { heardRows } from './message.js';
import { dropSince, failedTurn, reachBack, saved } from './replayStore.js';
import { forgetReplaySpans } from './spans.js';
import { threadFeeder, unplaceJumps } from './thread.js';
import { gapMs, stillMs, tripSettingsOf } from './tripSettings.js';

/**
 * One chunk of a unit's recompute, and whether there is more. The first drops the intervals that
 * began since the start of whatever was still open at `from`, with every state the engine holds;
 * each feeds the next `replayChunk` stored fixes and leaves in the REPLAY row where the next begins.
 * The engine keeps its states in calc_state, so a chunk resumes from what the one before left there.
 * A turn feeds the thread that is behind, or the other when that one has no chunk left; the row goes
 * only once neither has anything left: it runs up to the newest message stored, including those that
 * arrived while it ran, since `feed` leaves a unit with a REPLAY row to it.
 *
 * Between chunks the last kept fix is the next placed prior, and a fix still held back for a jump
 * is read again at the head of the next, so the chunks keep and cut exactly what one pass would.
 *
 * Nothing before `floor` is touched: the fixes older than that may already be gone, and an interval
 * deleted for want of them could not be written again.
 */
async function step(
  vehicleId: string,
  floor: Date,
  turn: { ask?: string; thread?: 'placed' | 'heard' },
  now: Date,
): Promise<boolean> {
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  turn.ask = pending?.ask;
  turn.thread = undefined;
  const unit = (
    await db
      .select({ ident: vehicle.ident, trip: vehicle.trip })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId))
  )[0];
  if (!pending || !unit?.ident) {
    if (pending) await saved(vehicleId, null);
    forgetReplaySpans(vehicleId);
    return false;
  }
  const ident = unit.ident;
  const settings = tripSettingsOf(unit);
  const covering = await alertsFor([vehicleId]);
  const heardSlugs = new Set(
    (covering.get(vehicleId) ?? []).filter(isHeard).map((row) => alertSlug(row.id)),
  );
  const hasHeard = heardSlugs.size > 0;
  const placedFeeder = hasHeard
    ? threadFeeder(DB_FEEDER, (_id, slug) => !heardSlugs.has(slug))
    : DB_FEEDER;
  const heardFeeder = threadFeeder(DB_FEEDER, (_id, slug) => heardSlugs.has(slug), true);
  const fixAt = async (at: string) => {
    const [stored] = rowsToMessages(await storedFixes.chunk(ident, new Date(at), false, 1));
    return stored && fixOf(stored);
  };

  let {
    next,
    after = false,
    held = false,
    prior: priorAt = null,
    began,
    givenUp: placedGone = false,
  } = pending;
  const { live, liveFrom, unheard } = pending;
  const wasBegun = next !== undefined;
  let heard: HeardState | undefined = hasHeard ? { ...heardPair(pending) } : undefined;
  if (next === undefined) {
    const asked = Date.parse(pending.from);
    const from = new Date(Math.max(Number.isNaN(asked) ? 0 : asked, floor.getTime()));
    const start = new Date(
      Math.max((await reachBack(vehicleId, from, stillMs(settings))).getTime(), floor.getTime()),
    );
    await db.transaction((tx) => dropSince(tx, vehicleId, start));
    next = start.toISOString();
    priorAt = (await lastFixBefore(ident, start))?.at.toISOString() ?? null;
    /// What was dropped is gone, so a chunk that fails from here resumes rather than starts again.
    const { ask, reached, failures } = pending;
    began = start.toISOString();
    placedGone = false;
    if (hasHeard) heard = { ...(heard ?? {}), next, after: false, givenUp: false };
    await saved(vehicleId, {
      from: pending.from,
      ask,
      next,
      after: false,
      prior: priorAt,
      reached,
      failures,
      began,
      live,
      liveFrom,
      unheard,
      ...(heard ? { heard } : {}),
    });
  }
  if (hasHeard && heard?.next === undefined) {
    /// A row written before the heard cursor: it continues from the row's own cursor when the
    /// recompute had begun, otherwise both threads start from the start found above.
    heard = {
      ...(heard ?? {}),
      next: wasBegun ? (pending.next ?? next) : next,
      after: wasBegun ? (pending.after ?? false) : false,
    };
  }

  /// The thread that is behind goes first, so the two stay a chunk apart: a late message restarts
  /// both from the earlier cursor, and one left at the start would send the other back there.
  const heardBehind =
    heard?.next !== undefined && next !== undefined && Date.parse(heard.next) < Date.parse(next);
  const order = heardBehind ? (['heard', 'placed'] as const) : (['placed', 'heard'] as const);
  let placedDone = false;
  for (const thread of order) {
    if (thread === 'placed' && next !== undefined && !placedGone) {
      turn.thread = 'placed';
      const prior = priorAt ? await fixAt(priorAt) : undefined;
      const most = limits.units.replayChunk + (held ? 1 : 0);
      const rows = await storedFixes.chunk(ident, new Date(next), after, most);
      if (rows.length > (held ? 1 : 0)) {
        const entry = {
          vehicleId,
          organizationId: vehicleId,
          messages: rowsToMessages(rows).map((m) => ({ ...m, deviceId: vehicleId })),
        };

        // Loaded here: the ingest and alerts modules feed the engine and read it through this adapter.
        const { engineInputs } = await import('../../domain/ingest/index.js');
        const { fireTransitions } = await import('../../domain/alerts/index.js');
        const messages =
          (await engineInputs([entry], pending.ask ?? pending.from, undefined, covering))[0]
            ?.messages ?? [];
        const kept = dropJumps(messages, prior, gapMs(settings)).at(-1);
        const tail: NormalizedMessage | undefined = messages.findLast((m) => fixOf(m));
        const keptAt = kept ? fixOf(kept)?.at.toISOString() : undefined;
        const carry = tail !== undefined && tail !== kept;
        const cursor = carry ? tail.timestamp.toISOString() : (rows.at(-1)?.timestamp ?? next);
        const further = !pending.reached || Date.parse(cursor) > Date.parse(pending.reached);
        /// The engine writes its states and intervals through `db`, so a chunk that fails part way
        /// leaves nothing of itself and the row still points at its start: the next turn feeds it
        /// again. Its firings go with it: one already written by the live feed or an earlier turn has its key.
        await db.transaction(async () => {
          await fireTransitions(
            await feedVehicle({ ...entry, messages }, prior, settings, placedFeeder),
            now,
            undefined,
            judgedOf({ ...pending, began }),
          );
          await saved(vehicleId, {
            from: pending.from,
            ask: pending.ask,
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
            ...(heard ? { heard } : {}),
          });
        });
        return true;
      }
      /// A held fix is read again once another confirms it, so its cursor stays.
      placedDone = !held;
    }

    if (thread === 'heard' && hasHeard && heard && heard.next !== undefined && !heard.givenUp) {
      turn.thread = 'heard';
      const hfrom = new Date(heard.next);
      const hafter = heard.after ?? false;
      const clock = new Date(Math.max(now.getTime(), Date.now()));
      const until = new Date(clock.getTime() + limits.units.fixAhead);
      const rows = await storedMessages.chunk(
        ident,
        hfrom,
        hafter,
        limits.units.replayChunk,
        until,
      );
      if (rows.length > 0) {
        const entry = {
          vehicleId,
          organizationId: vehicleId,
          messages: heardRows(rows).map((m) => ({ ...m, deviceId: vehicleId })),
        };
        const { engineInputs } = await import('../../domain/ingest/index.js');
        const { fireTransitions } = await import('../../domain/alerts/index.js');
        const read =
          (await engineInputs([entry], pending.ask ?? pending.from, undefined, covering, true))[0]
            ?.messages ?? [];
        const fixBefore = await lastFixBefore(
          ident,
          hafter ? new Date(hfrom.getTime() + 1) : hfrom,
        );
        const messages = unplaceJumps(read, fixBefore, gapMs(settings));
        const cursor = rows.at(-1)?.timestamp ?? heard.next;
        const further = !heard.reached || Date.parse(cursor) > Date.parse(heard.reached);
        const previous = await lastMessageBefore(ident, hfrom, hafter);
        const prior = previous ? { at: previous, lat: 0, lon: 0 } : undefined;
        const nextHeard: HeardState = {
          ...heard,
          next: cursor,
          after: true,
          reached: further ? cursor : heard.reached,
          failures: further ? undefined : heard.failures,
        };
        await db.transaction(async () => {
          await fireTransitions(
            await feedVehicle({ ...entry, messages }, prior, settings, heardFeeder, false),
            now,
            undefined,
            judgedOf({
              ...pending,
              began,
              live: heard.live,
              liveFrom: heard.liveFrom,
            }),
          );
          await saved(vehicleId, {
            from: pending.from,
            ask: pending.ask,
            /// With no fix left the placed cursor goes along: one left behind would send every late
            /// message of a unit without places back to where the recompute began.
            ...(placedDone ? { next: cursor, after: true } : { next, after }),
            held,
            prior: priorAt,
            reached: pending.reached,
            failures: pending.failures,
            began,
            live,
            liveFrom,
            unheard,
            ...(placedGone ? { givenUp: true } : {}),
            heard: nextHeard,
          });
        });
        return true;
      }
    }
  }
  await saved(vehicleId, null);
  forgetReplaySpans(vehicleId);
  return false;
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
      const turn: { ask?: string; thread?: 'placed' | 'heard' } = {};
      try {
        if (await serially(() => step(vehicleId, floor, turn, now))) more.push(vehicleId);
        else done += 1;
      } catch (err) {
        await serially(() => failedTurn(vehicleId, turn.ask, err, now, turn.thread)).catch(
          (again: unknown) => failed('a failed recompute not recorded', again, { vehicleId }),
        );
      }
    }
    round = more;
  }
  return done;
}
