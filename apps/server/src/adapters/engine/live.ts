// The live feed: a unit's new messages through the placed thread and, when it has heard alerts, the
// heard thread too, or one recompute for a batch that is late or swept.

import type { AlertRow } from '../../db/schema.js';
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

export type FeedDecision =
  | { kind: 'none' }
  | { kind: 'feed' }
  | { kind: 'replay'; from: Date; notFed: [Date, Date] };

/**
 * Whether a unit's batch can be fed, has nothing to feed, or must go to a recompute. Decided before
 * `engineInputs` so a batch that is going to a recompute never makes it read the span from an old
 * message to today.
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
  if (pending?.began || pending?.next !== undefined || pending?.heard?.next !== undefined) {
    return {
      kind: 'replay',
      from: firstHeard?.timestamp ?? (firstPlaced?.timestamp as Date),
      notFed,
    };
  }
  const gap = gapMs(settings);
  const still = stillMs(settings);
  const asks = [
    askFrom(firstPlaced?.timestamp, fixBefore?.at, now, gap, still),
    hasHeard && firstHeard
      ? askFrom(firstHeard.timestamp, messageBefore, now, gap, still)
      : undefined,
  ].flatMap((at) => (at ? [at.getTime()] : []));
  if (asks.length > 0) return { kind: 'replay', from: new Date(Math.min(...asks)), notFed };
  return { kind: 'feed' };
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
): Promise<Transition[]> {
  const heardSlugs = new Map<string, Set<string>>();
  for (const [vehicleId, rows] of covering) {
    const slugs = new Set(rows.filter(isHeard).map((row) => alertSlug(row.id)));
    if (slugs.size > 0) heardSlugs.set(vehicleId, slugs);
  }
  const anyHeard = heardSlugs.size > 0;
  const placedFeeder = anyHeard
    ? threadFeeder(DB_FEEDER, (id, slug) => !heardSlugs.get(id)?.has(slug))
    : DB_FEEDER;
  const heardFeeder = threadFeeder(
    DB_FEEDER,
    (id, slug) => heardSlugs.get(id)?.has(slug) ?? false,
    true,
  );
  const placedById = new Map(placedInput.map((entry) => [entry.vehicleId, entry]));
  const heardById = new Map(heardInput.map((entry) => [entry.vehicleId, entry]));
  const ids = [...new Set([...placedById.keys(), ...heardById.keys()])];
  const [waiting, trips] = await Promise.all([pendingReplays(ids), tripsOf(ids)]);
  /// Units whose messages run without a silence go through the engine together: it reads and writes
  /// their states in one call each, where a call per unit would cost a dozen round trips apiece.
  const togetherPlaced: VehicleMessages[] = [];
  const togetherHeard: VehicleMessages[] = [];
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
    const pending = waiting.get(vehicleId);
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
    );
    if (decision.kind === 'none') continue;
    if (decision.kind === 'replay') {
      await requestReplay(vehicleId, decision.from, decision.notFed);
      continue;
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
    if (hasHeard && heard && heardMessages.length > 0 && newest && first) {
      /// Only its time is read: jumps are judged against the last fix.
      const before = messageBefore && { at: messageBefore, lat: 0, lon: 0 };
      const messages = unplaceJumps(heardMessages, prior.get(first.ident ?? ''), gap);
      const runs = runsOf(messages, before, gap);
      if (pending) pair.heard = [newest, first.timestamp];
      const [run] = runs;
      if (runs.length === 1 && run?.[0]?.ident) togetherHeard.push({ ...heard, messages: run });
      else if (runs.length > 1)
        made.push(
          ...(await feedVehicle({ ...heard, messages }, before, settings, heardFeeder, false)),
        );
    }
    if (pending && (pair.placed || pair.heard)) judged.push([vehicleId, pending, pair]);
  }
  if (togetherPlaced.length > 0) made.push(...(await throughEngine(togetherPlaced, placedFeeder)));
  if (togetherHeard.length > 0) made.push(...(await throughEngine(togetherHeard, heardFeeder)));
  /// After the engine took them; what a failed feed or a dropped jump left, the recompute judges.
  await savePending(judged);
  return made;
}
