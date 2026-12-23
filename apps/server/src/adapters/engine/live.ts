// The live feed: a unit's new messages through the placed thread and, when it has heard alerts, the
// heard thread too, or one recompute for a batch that is late or swept.

import { and, eq } from 'drizzle-orm';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { DAY_MS, SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { type AlertRow, calcState } from '../../db/schema.js';
import { alertSlug, isHeard } from './alerts.js';
import { requestReplay } from './ask.js';
import { tripsOf } from './context.js';
import {
  DB_FEEDER,
  dropJumps,
  type Fix,
  feedVehicle,
  type Pending,
  pendingReplays,
  runsOf,
  throughEngine,
} from './feed.js';
import { alertHears, feedHeard, type HeardHeld, type HeardRow } from './heard.js';
import { closedAlertEnds } from './jobContext.js';
import { type Fed, savePending } from './judged.js';
import type { Transition, VehicleMessages } from './message.js';
import { threadFeeder, unplaceJumps } from './thread.js';
import { gapMs, stillMs, TRIP_DEFAULTS, type TripSettings } from './tripSettings.js';

/// Where a recompute must start when a thread's batch cannot go on top of its state: the batch is
/// older than the thread's last message, or that is old enough that the sweeper may have closed
/// what the batch continues. Undefined when it can be fed.
function askFrom(
  first: Date | undefined,
  before: Date | undefined,
  now: Date,
  gap: number,
  still: number,
): Date | undefined {
  if (!first || !before) return undefined;
  if (first <= before) return first;
  const swept =
    before.getTime() < now.getTime() - gap - still && first.getTime() - before.getTime() < gap;
  return swept ? new Date(before.getTime() - still) : undefined;
}

/// When the last gap sweep ran, or undefined before one has: the row `runSweeps` keeps.
export async function lastSweepAt(): Promise<Date | undefined> {
  const [row] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(and(eq(calcState.deviceKey, `sweep:${currentOrg()}`), eq(calcState.name, 'sweep')));
  const at = (row?.state as { at?: string } | undefined)?.at;
  return at ? new Date(at) : undefined;
}

/// Each unit's newest closed alert interval ends, for the units of a batch whose first heard
/// message is before the last sweep: a later message cannot have been closed by it. One query
/// for the whole batch, reading only each unit's heard alert types and ends within the longest
/// threshold before its first heard message, and none for a live batch whose messages are all
/// after the sweep.
export async function sweptAlertEnds(
  vehicleIds: string[],
  heardById: Map<string, VehicleMessages>,
  heardRowsById: Map<string, HeardRow[]>,
  trips: Map<string, TripSettings>,
  lastSweep: Date | undefined,
): Promise<Map<string, Map<string, Date>> | undefined> {
  if (!lastSweep) return undefined;
  const scopes = vehicleIds.flatMap((vehicleId) => {
    const first = heardById.get(vehicleId)?.messages[0]?.timestamp;
    const rows = heardRowsById.get(vehicleId) ?? [];
    if (!first || rows.length === 0 || first.getTime() >= lastSweep.getTime()) return [];
    const gap = gapMs(trips.get(vehicleId) ?? TRIP_DEFAULTS);
    return [
      {
        vehicleId,
        types: rows.map((row) => alertSlug(row.id)),
        since: new Date(first.getTime() - Math.max(DAY_MS, gap)),
      },
    ];
  });
  return scopes.length > 0 ? closedAlertEnds(scopes) : undefined;
}

/// The earliest alert a sweep closed whose first message in the batch that it hears is close
/// enough after the end to continue the same episode.
function sweptAsk(
  rows: HeardRow[] | undefined,
  ends: Map<string, Date> | undefined,
  messages: NormalizedMessage[],
  lastSweep: Date | undefined,
  now: Date,
  gap: number,
): Date | undefined {
  if (!rows || !ends || !lastSweep || lastSweep.getTime() > now.getTime()) return undefined;
  let earliest: Date | undefined;
  for (const row of rows) {
    const end = ends.get(alertSlug(row.id));
    if (!end) continue;
    const threshold = Math.max(gap, row.timing.ignoreUnderS * SECOND_MS);
    if (lastSweep.getTime() - end.getTime() <= threshold) continue;
    const heard = messages.find((message) => alertHears(row, message))?.timestamp;
    if (!heard) continue;
    if (heard.getTime() <= end.getTime() || heard.getTime() - end.getTime() > threshold) continue;
    if (!earliest || end.getTime() < earliest.getTime()) earliest = end;
  }
  return earliest ? new Date(earliest) : undefined;
}

export type FeedDecision =
  | { kind: 'none' }
  | { kind: 'feed'; heard: boolean }
  | { kind: 'replay'; from: Date; notFed: [Date, Date]; threads: 'both' | 'heard' };

/**
 * Whether a unit's batch can be fed, has nothing to feed, or must go to a recompute, judged per
 * thread: the placed thread against the last fix, the heard thread against the last message heard.
 * A heard thread only behind asks for a heard-only row, so the placed thread keeps feeding live.
 * Decided before `engineInputs` so a batch that is going to a recompute never makes it read the
 * span from an old message to today.
 */
export function decideFeed(
  pending: Pending | undefined,
  placed: VehicleMessages | undefined,
  heard: VehicleMessages | undefined,
  hasHeard: boolean,
  fixBefore: Fix | undefined,
  messageBefore: Date | undefined,
  settings: TripSettings,
  now: Date,
  lastSweep?: Date,
  swept?: { rows?: HeardRow[]; ends?: Map<string, Date> },
): FeedDecision {
  const placedMessages = placed?.messages ?? [];
  const heardMessages = hasHeard ? (heard?.messages ?? []) : placedMessages;
  const firstHeard = heardMessages[0];
  const newestHeard = heardMessages.at(-1)?.timestamp;
  const firstPlaced = placedMessages[0];
  const newestPlaced = placedMessages.at(-1)?.timestamp;
  if (!firstHeard && !firstPlaced) return { kind: 'none' };
  const stamps = [firstHeard?.timestamp, newestHeard, firstPlaced?.timestamp, newestPlaced].filter(
    (one): one is Date => one !== undefined,
  );
  const notFed: [Date, Date] = [
    new Date(Math.min(...stamps.map((one) => one.getTime()))),
    new Date(Math.max(...stamps.map((one) => one.getTime()))),
  ];
  const gap = gapMs(settings);
  const still = stillMs(settings);
  const placedAsk = askFrom(firstPlaced?.timestamp, fixBefore?.at, now, gap, still);
  const lateHeard =
    hasHeard && firstHeard
      ? askFrom(firstHeard.timestamp, messageBefore, now, gap, still)
      : undefined;
  const sweptFrom = sweptAsk(swept?.rows, swept?.ends, heardMessages, lastSweep, now, gap);
  const heardAsk = lateHeard ?? sweptFrom;
  if (pending?.heardOnly) {
    if (placedAsk) {
      const from = heardAsk && heardAsk.getTime() < placedAsk.getTime() ? heardAsk : placedAsk;
      return { kind: 'replay', from, notFed, threads: 'both' };
    }
    if (heardAsk) return { kind: 'replay', from: heardAsk, notFed, threads: 'heard' };
    return {
      kind: 'feed',
      heard: hasHeard && pending.began === undefined && pending.heard?.next === undefined,
    };
  }
  if (pending?.began || pending?.next !== undefined || pending?.heard?.next !== undefined) {
    return { kind: 'replay', from: notFed[0], notFed, threads: 'both' };
  }
  if (placedAsk) {
    const from = heardAsk && heardAsk.getTime() < placedAsk.getTime() ? heardAsk : placedAsk;
    return { kind: 'replay', from, notFed, threads: 'both' };
  }
  if (heardAsk) return { kind: 'replay', from: heardAsk, notFed, threads: 'heard' };
  return { kind: 'feed', heard: hasHeard };
}

/**
 * The messages a batch brought, through the engine, and the transitions they made: the fixes in
 * `placedInput` through the placed thread, and every message of a unit with heard alerts in
 * `heardInput` through the heard one. A unit either thread cannot continue is recomputed instead,
 * both threads, on the next sweep.
 *
 * The caller runs it inside `serially`, in the same turn as the write that produced `prior`.
 */
export async function feed(
  placedInput: VehicleMessages[],
  heardInput: VehicleMessages[],
  prior: Map<string, Fix>,
  heardBefore: Map<string, Date>,
  covering: Map<string, AlertRow[]>,
  now = new Date(),
  heldHeard?: Map<string, [Date, Date]>,
  sweptEnds?: Map<string, Map<string, Date>>,
): Promise<Transition[]> {
  const heardRowsById = new Map<string, HeardRow[]>();
  for (const [vehicleId, rows] of covering) {
    const heardRows = rows.filter(isHeard);
    if (heardRows.length > 0) heardRowsById.set(vehicleId, heardRows);
  }
  const heardSlugs = new Map<string, Set<string>>();
  for (const [vehicleId, rows] of heardRowsById)
    heardSlugs.set(vehicleId, new Set(rows.map((row) => alertSlug(row.id))));
  const anyHeard = heardSlugs.size > 0;
  const placedFeeder = anyHeard
    ? threadFeeder(DB_FEEDER, (id, slug) => !heardSlugs.get(id)?.has(slug))
    : DB_FEEDER;
  const placedById = new Map(placedInput.map((entry) => [entry.vehicleId, entry]));
  const heardById = new Map(heardInput.map((entry) => [entry.vehicleId, entry]));
  const ids = [...new Set([...placedById.keys(), ...heardById.keys()])];
  const stateIds = ids.filter((id) => heardRowsById.has(id));
  const stateNames = [
    ...new Set(
      stateIds.flatMap((id) =>
        (heardRowsById.get(id) ?? []).map((row) => `interval:${alertSlug(row.id)}`),
      ),
    ),
  ];
  const [waiting, trips, lastSweep, heardStates] = await Promise.all([
    pendingReplays(ids),
    tripsOf(ids),
    anyHeard ? lastSweepAt() : Promise.resolve(undefined),
    stateNames.length > 0
      ? DB_FEEDER.context.states.getBatch<unknown>(stateNames, stateIds)
      : Promise.resolve(new Map<string, Map<string, unknown>>()),
  ]);
  const ends = sweptEnds ?? (await sweptAlertEnds(ids, heardById, heardRowsById, trips, lastSweep));
  /// Units whose messages run without a silence go through the engine together: it reads and writes
  /// their states in one call each, where a call per unit would cost a dozen round trips apiece.
  const togetherPlaced: VehicleMessages[] = [];
  const togetherHeard: { entries: VehicleMessages[]; keep: Map<string, Set<string>> }[] = [];
  const made: Transition[] = [];
  const judged: [string, Pending, Fed][] = [];

  for (const vehicleId of ids) {
    const hasHeard = heardSlugs.has(vehicleId);
    const placed = placedById.get(vehicleId);
    const heard = hasHeard ? heardById.get(vehicleId) : undefined;
    const placedMessages = placed?.messages ?? [];
    const heardMessages = hasHeard ? (heard?.messages ?? []) : placedMessages;
    const first = heardMessages[0];
    const newest = heardMessages.at(-1)?.timestamp;
    let pending = waiting.get(vehicleId);
    const settings = trips.get(vehicleId) ?? TRIP_DEFAULTS;
    const fixBefore = prior.get(placedMessages[0]?.ident ?? '');
    const messageBefore = heardBefore.get(first?.ident ?? placedMessages[0]?.ident ?? '');
    const decision = decideFeed(
      pending,
      placed,
      heard,
      hasHeard,
      fixBefore,
      messageBefore,
      settings,
      now,
      lastSweep,
      {
        rows: heardRowsById.get(vehicleId),
        ends: ends?.get(vehicleId),
      },
    );
    if (decision.kind === 'none') continue;
    const sendHeard = decision.kind === 'feed' ? decision.heard : false;
    if (decision.kind === 'replay') {
      await requestReplay(vehicleId, decision.from, decision.notFed, decision.threads === 'heard');
      if (decision.threads === 'both') continue;
      pending = (await pendingReplays([vehicleId])).get(vehicleId);
    }
    const gap = gapMs(settings);
    const pair: Fed = {};
    if (placed && placedMessages.length > 0) {
      const kept = dropJumps(placedMessages, fixBefore, gap);
      const runs = runsOf(kept, fixBefore, gap);
      if (pending) pair.placed = [kept.at(-1)?.timestamp, placedMessages[0]?.timestamp];
      const [run] = runs;
      if (runs.length === 1 && run?.[0]?.ident) togetherPlaced.push({ ...placed, messages: run });
      else if (runs.length > 1)
        made.push(...(await feedVehicle(placed, fixBefore, settings, placedFeeder)));
    }
    if (pending && decision.kind === 'feed' && !decision.heard && hasHeard) {
      const skipped = heldHeard?.get(vehicleId);
      if (skipped) pair.heardUnheard = skipped;
      else if (first && newest) pair.heardUnheard = [first.timestamp, newest];
    }
    if (sendHeard && hasHeard && heard && heardMessages.length > 0 && newest && first) {
      /// Only its time is read: jumps are judged against the last fix.
      const messages = unplaceJumps(heardMessages, prior.get(first.ident ?? ''), gap);
      if (pending) pair.heard = [newest, first.timestamp];
      const heardRows = heardRowsById.get(vehicleId) ?? [];
      made.push(
        ...(await feedHeard(
          heard,
          messages,
          heardRows,
          settings,
          (slugs) => threadFeeder(DB_FEEDER, (_id, slug) => slugs.has(slug), true),
          (feed: HeardHeld) => {
            let batch = togetherHeard[feed.index];
            if (!batch) {
              batch = { entries: [], keep: new Map() };
              togetherHeard[feed.index] = batch;
            }
            batch.entries.push(feed.entry);
            batch.keep.set(vehicleId, feed.slugs);
          },
          heardStates.get(vehicleId) ?? new Map<string, unknown>(),
        )),
      );
    }
    if (pending && (pair.placed || pair.heard || pair.heardUnheard))
      judged.push([vehicleId, pending, pair]);
  }
  if (togetherPlaced.length > 0) made.push(...(await throughEngine(togetherPlaced, placedFeeder)));
  for (const batch of togetherHeard) {
    if (!batch || batch.entries.length === 0) continue;
    const feeder = threadFeeder(
      DB_FEEDER,
      (id, slug) => batch.keep.get(id)?.has(slug) ?? false,
      true,
    );
    made.push(...(await throughEngine(batch.entries, feeder)));
  }
  /// After the engine took them; what a failed feed or a dropped jump left, the recompute judges.
  await savePending(judged);
  return made;
}
