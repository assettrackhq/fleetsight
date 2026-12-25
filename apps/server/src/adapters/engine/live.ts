// The live feed: a unit's new messages through the placed thread and, when it has heard alerts, the
// heard thread too, or one recompute for a batch that is late or swept.

import { SECOND_MS } from '../../config/time.js';
import type { AlertRow } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { alertSlug, isHeard } from './alerts.js';
import { type HeardAsk, requestReplay } from './ask.js';
import { tripsOf } from './context.js';
import { driverFeeder } from './driverEvidence.js';
import {
  feederIn,
  feedVehicle,
  type Pending,
  pendingReplays,
  runsOf,
  throughEngine,
} from './feed.js';
import type { Fix } from './fixJumps.js';
import {
  alertHears,
  feedHeard,
  type HeardHeld,
  type HeardRow,
  mergeHeldUntil,
  silenceOf,
} from './heard.js';
import { type HeldJump, judgeJumps, liveProgress, saveHeldJumps } from './heldJumps.js';
import { holesToAsk } from './holeTries.js';
import { type Fed, heardPair, savePending } from './judged.js';
import type { Transition, VehicleMessages } from './message.js';
import { lastSweepAt, sweptAlertEnds, sweptAsk } from './swept.js';
import { threadFeeder, unplaceJumps } from './thread.js';
import { gapMs, stillMs, TRIP_DEFAULTS, type TripSettings } from './tripSettings.js';

/// Where a recompute must start when a thread's batch cannot go on top of its state: the batch is
/// older than the thread's last message, or that is old enough that the sweeper may have closed
/// what the batch continues. A swept placed alert may continue from its stored interval's end
/// under its own, longer silence. Undefined when it can be fed.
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

export type FeedDecision =
  | { kind: 'none' }
  | { kind: 'feed'; heard: boolean }
  | {
      kind: 'replay';
      from: Date;
      notFed: [Date, Date];
      threads: 'both' | 'heard';
      heardAsk?: HeardAsk;
    };

const earlier = (a: Date | undefined, b: Date | undefined) => (a && b ? (a < b ? a : b) : (a ?? b));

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
  heardHole?: string,
  placedRows: HeardRow[] = [],
  placedEnds?: Map<string, Date>,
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
  /// The placed sweep stands one trip gap behind the clock. A placed alert whose own silence lasts
  /// longer rejoins there, from the episode end a recompute over the whole history would continue.
  const sweptPlaced = sweptAsk(
    placedRows,
    placedEnds,
    placedMessages,
    lastSweep && new Date(lastSweep.getTime() - gap),
    now,
    gap,
    (row) => row.timing.ignoreUnderS * SECOND_MS,
  )?.from;
  const placedFrom = earlier(placedAsk, sweptPlaced);

  const heardSilence = hasHeard
    ? Math.max(gap, ...(swept?.rows ?? []).map((row) => silenceOf(row, gap)))
    : gap;
  const lateHeard =
    hasHeard && firstHeard
      ? askFrom(firstHeard.timestamp, messageBefore, now, heardSilence, still)
      : undefined;
  const sweptResult = sweptAsk(swept?.rows, swept?.ends, heardMessages, lastSweep, now, gap);
  const sweptFrom = sweptResult?.from;
  const heardFrom = earlier(lateHeard, sweptFrom);
  /// With its recompute row gone, a heard thread's hole is what tells a later message to bring it back.
  const repair =
    !pending && hasHeard && heardHole && firstHeard && firstHeard.timestamp > new Date(heardHole)
      ? firstHeard.timestamp
      : undefined;
  if (!pending?.heardOnly && (pending?.began || pending?.next || pending?.heard?.next)) {
    /// A message without a place is none of the placed thread's, which keeps its cursor.
    if (!firstPlaced) return { kind: 'replay', from: notFed[0], notFed, threads: 'heard' };
    const from = firstPlaced.timestamp;
    return { kind: 'replay', from, notFed, threads: 'both', heardAsk: { from: notFed[0] } };
  }
  const waits = pending?.began === undefined && pending?.heard?.next === undefined;
  const heldMap = waits ? pending?.heard?.heldUntil : undefined;
  const nextHeld = mergeHeldUntil(waits ? heldMap : undefined, sweptResult?.heldUntil);
  let held: Date | undefined;
  if (hasHeard && waits && heldMap) {
    for (const [slug, until] of Object.entries(heldMap)) {
      const row = (swept?.rows ?? []).find((one) => alertSlug(one.id) === slug);
      if (!row) continue;
      const limit = Date.parse(until);
      let latest: Date | undefined;
      for (const message of heardMessages) {
        const at = message.timestamp;
        if (at.getTime() > limit || !alertHears(row, message)) continue;
        if (!latest || at.getTime() > latest.getTime()) latest = at;
        if (!held || at.getTime() < held.getTime()) held = at;
      }
      if (!latest) continue;
      const extended = new Date(latest.getTime() + silenceOf(row, gap)).toISOString();
      if (!nextHeld?.[slug] || extended > nextHeld[slug]) {
        if (nextHeld) nextHeld[slug] = extended;
      }
    }
  }
  const heardAsk = {
    from: earlier(earlier(heardFrom, repair), held),
    ...(nextHeld !== undefined ? { heldUntil: nextHeld } : {}),
  };
  if (placedFrom) return { kind: 'replay', from: placedFrom, notFed, threads: 'both', heardAsk };
  if (heardAsk.from)
    return { kind: 'replay', from: heardAsk.from, notFed, threads: 'heard', heardAsk };
  return { kind: 'feed', heard: hasHeard && (!pending?.heardOnly || waits) };
}

/**
 * The messages a batch brought, through the engine, and the transitions they made: the fixes in
 * `placedInput` through the placed thread, and every message of a unit with heard alerts in
 * `heardInput` through the heard one. A unit either thread cannot continue is recomputed instead,
 * both threads, on the next sweep.
 *
 * The caller runs it inside the unit's lane, in the same turn as the write that produced `prior`.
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
  run?: RunSettings,
): Promise<Transition[]> {
  const base = await driverFeeder(feederIn(run), covering);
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
    ? threadFeeder(base, (id, slug) => !heardSlugs.get(id)?.has(slug))
    : base;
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
  const [{ waiting, jumps, heardHoles }, trips, lastSweep, heardStates] = await Promise.all([
    liveProgress(ids),
    tripsOf(ids),
    anyHeard ? lastSweepAt() : Promise.resolve(undefined),
    stateNames.length > 0
      ? base.context.states.getBatch<unknown>(stateNames, stateIds)
      : Promise.resolve(new Map<string, Map<string, unknown>>()),
  ]);
  const ends = sweptEnds ?? (await sweptAlertEnds(ids, heardById, heardRowsById, trips, lastSweep));
  const askable = await holesToAsk(heardHoles, covering, trips, TRIP_DEFAULTS);
  /// Units whose messages run without a silence go through the engine together: it reads and writes
  /// their states in one call each, where a call per unit would cost a dozen round trips apiece.
  const togetherPlaced: VehicleMessages[] = [];
  const togetherHeard: { entries: VehicleMessages[]; keep: Map<string, Set<string>> }[] = [];
  const made: Transition[] = [];
  const judged: [string, Pending, Fed][] = [];
  const heldToSave: [string, HeldJump | undefined][] = [];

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
      askable.get(vehicleId),
      (covering.get(vehicleId) ?? []).filter((row) => !isHeard(row)),
    );
    if (decision.kind === 'none') continue;
    let sendHeard = decision.kind === 'feed' ? decision.heard : false;
    if (decision.kind === 'replay') {
      const { from, notFed, threads, heardAsk } = decision;
      await requestReplay(vehicleId, from, notFed, threads === 'heard', heardAsk);
      if (decision.threads === 'both') continue;
      pending = (await pendingReplays([vehicleId])).get(vehicleId);
    }
    const gap = gapMs(settings);
    const pair: Fed = {};
    const held = jumps.get(vehicleId);
    /// A recompute may have moved the stored tail past this row, which it then replaces itself.
    const carried =
      held?.message.timestamp.getTime() === fixBefore?.at.getTime() ? held : undefined;
    const clean = judgeJumps(placedMessages, fixBefore, gap, carried);
    const kept = clean.messages;
    /// The heard thread took the carried fix without its place, and past it hears it no more.
    if (hasHeard && carried && kept[0] === carried.message) {
      const notFed: [Date, Date] | undefined =
        sendHeard && first && newest ? [first.timestamp, newest] : undefined;
      await requestReplay(vehicleId, carried.message.timestamp, notFed, true);
      pending = (await pendingReplays([vehicleId])).get(vehicleId);
      sendHeard = false;
    }
    if (placed && placedMessages.length > 0) {
      if (held || clean.held) heldToSave.push([vehicleId, clean.held]);
      const previous = carried?.prior ?? fixBefore;
      const runs = runsOf(kept, previous, gap);
      if (pending) pair.placed = [kept.at(-1)?.timestamp, placedMessages[0]?.timestamp];
      const [run] = runs;
      if (runs.length === 1 && run?.[0]?.ident) togetherPlaced.push({ ...placed, messages: run });
      else if (runs.length > 1)
        made.push(
          ...(await feedVehicle({ ...placed, messages: kept }, previous, settings, placedFeeder)),
        );
    }
    if (pending && decision.kind === 'feed' && !decision.heard && hasHeard) {
      const skipped = heldHeard?.get(vehicleId);
      if (skipped) pair.heardUnheard = skipped;
      else if (first && newest) pair.heardUnheard = [first.timestamp, newest];
    }
    if (sendHeard && hasHeard && heard && heardMessages.length > 0 && newest && first) {
      const messages = unplaceJumps(heardMessages, kept);
      if (pending) pair.heard = [newest, first.timestamp];
      const heardRows = heardRowsById.get(vehicleId) ?? [];
      made.push(
        ...(await feedHeard(
          heard,
          messages,
          heardRows,
          settings,
          (slugs) => threadFeeder(base, (_id, slug) => slugs.has(slug), true),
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
      judged.push([
        vehicleId,
        /// The row's own pair stood for the heard thread too until it moves on alone.
        hasHeard ? { ...pending, heard: heardPair(pending) } : pending,
        pair,
      ]);
  }
  if (togetherPlaced.length > 0) made.push(...(await throughEngine(togetherPlaced, placedFeeder)));
  for (const batch of togetherHeard) {
    if (!batch || batch.entries.length === 0) continue;
    const feeder = threadFeeder(base, (id, slug) => batch.keep.get(id)?.has(slug) ?? false, true);
    made.push(...(await throughEngine(batch.entries, feeder)));
  }
  /// After the engine took them; what a failed feed or a dropped jump left, the recompute judges.
  await Promise.all([savePending(judged), saveHeldJumps(heldToSave)]);
  return made;
}
