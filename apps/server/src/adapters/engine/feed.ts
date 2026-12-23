// What the engine is fed and in what order: fixes cleaned of jumps, a silence that ends whatever was
// open before it, and a recompute when a batch arrives after the fixes that followed it.
import { METRES_PER_KM, SECOND_MS } from '@routly/contract';
import { and, desc, eq, inArray, like, lt, ne, sql } from 'drizzle-orm';
import {
  haversineDistance,
  IntervalEngine,
  IntervalSweeper,
  type JobContext,
  type NormalizedMessage,
} from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { HOUR_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { calcState, telemetry } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { TENANT, tripsOf } from './context.js';
import { jobContext } from './jobContext.js';
import { savePending, withUnheard } from './judged.js';
import type { Transition, VehicleMessages } from './message.js';
import { gapMs, stillMs, TRIP_DEFAULTS, type TripSettings } from './tripSettings.js';

export type Fix = { at: Date; lat: number; lon: number };

/// The engine's names for what it keeps per unit. The connectivity monitor keeps its own state under
/// the same prefix and writes intervals of its own, and neither is recomputed from fixes.
const STATES = 'interval:%';
export const MONITOR_STATE = 'interval:connectivity-monitor';
export const MONITOR_TYPE = 'connectivity';
/// A recompute waiting for the next sweep, one row per unit, beside the engine's own states.
export const REPLAY = 'replay';
/**
 * A REPLAY row: the moment to recompute from, and once a recompute has begun, where its next chunk
 * starts: at `next`, or just after it with `after`. `held` says the fix at `next` was held back as a
 * possible jump and is read again, with one fix more so the chunk always moves on. `prior` is the
 * last fix kept before the chunk, read back by its time.
 * `ask` names the ask, so late failures stay on it; `askedAt` is its first ask, absent stays late.
 * `reached` is the furthest cursor any recompute of the unit got to, and `failures` counts the turns
 * that failed since: a chunk that goes past `reached` clears it, while chunks run again behind it,
 * after a restart or a new ask, do not, so a unit failing at one spot counts up whatever asks come
 * in and one that gets further clears the count. Both live as long as the row.
 * `began` is the moment a recompute dropped the unit's states from, so the live feed leaves the
 * unit to it from then on, even after an ask rewrites the row to start over. `live` is the newest
 * fix the live feed judged while the row waited to begin and `liveFrom` the first, and `unheard`
 * the batches it did not feed that lie at or before `live`: the recompute acts only on fixes the
 * live feed did not judge (`judged.ts`). All live as long as the row.
 */
export type Pending = {
  from: string;
  ask?: string;
  askedAt?: string;
  next?: string;
  after?: boolean;
  held?: boolean;
  prior?: string | null;
  reached?: string;
  failures?: number;
  began?: string;
  live?: string;
  liveFrom?: string;
  unheard?: [string, string][];
};

/// When a REPLAY row was last asked for or last had its turn: the order the next sweep takes them.
export const turnedAt = () => sql`clock_timestamp()`;

/// Whether a fix at `at` is still ahead of the recompute: its next chunk, or its start, reads it.
const ahead = (pending: Pending, at: Date) => {
  const edge = Date.parse(pending.next ?? pending.from);
  return pending.after ? at.getTime() > edge : at.getTime() >= edge;
};

/// A new engine for every call: an engine compiles a unit's calculators the first time it sees the
/// unit and keeps them for its life, and a unit's calculators change with its settings and sensors.
const throughEngine = async (batch: VehicleMessages[], feeder = DB_FEEDER): Promise<Transition[]> =>
  (await new IntervalEngine(feeder.context).process(batch)).transitions;

let chain: Promise<unknown> = Promise.resolve();
/**
 * A batch's write and feed, a recompute and a sweep each read a unit's state and write it back, so
 * two at once would each resume from the state the other is about to replace. One at a time, in the
 * order they were asked.
 */
export function serially<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work);
  chain = run.catch(() => undefined);
  return run;
}

export const fixOf = (m: NormalizedMessage): Fix | undefined =>
  m.lat === null || m.lon === null ? undefined : { at: m.timestamp, lat: m.lat, lon: m.lon };

/// A silence as long as the unit's gap excuses any distance: it may have been carried, or driven
/// with no fix.
function plausible(a: Fix, b: Fix, gap: number): boolean {
  const ms = b.at.getTime() - a.at.getTime();
  if (ms >= gap) return true;
  const km = haversineDistance(a.lat, a.lon, b.lat, b.lon) / METRES_PER_KM;
  return km <= (limits.units.jumpKmh * Math.max(ms, SECOND_MS)) / HOUR_MS;
}

/**
 * The fixes without the ones that jump. A fix too far from the last kept one is held back, and kept
 * only if the next agrees with it: then the unit was really there, and the fix before was the bad
 * one. A held fix nothing follows is dropped, so one bad fix costs at most one good one.
 */
export function dropJumps(
  messages: NormalizedMessage[],
  prior: Fix | undefined,
  gap: number,
): NormalizedMessage[] {
  const kept: NormalizedMessage[] = [];
  let last = prior;
  let held: NormalizedMessage | undefined;
  for (const message of messages) {
    const here = fixOf(message);
    if (!here) continue;
    const heldAt = held && fixOf(held);
    if (!last || plausible(last, here, gap)) {
      kept.push(message);
    } else if (held && heldAt && plausible(heldAt, here, gap)) {
      kept.push(held, message);
    } else {
      held = message;
      continue;
    }
    last = here;
    held = undefined;
  }
  return kept;
}

/// The unit's engine states, minus the monitor's.
export function statesOf(vehicleId: string) {
  return and(
    eq(calcState.deviceKey, vehicleId),
    like(calcState.name, STATES),
    ne(calcState.name, MONITOR_STATE),
  );
}

export type Partitioned = Record<string, { openedAt?: string; pendingSince?: string }>;

/// Where the engine keeps what it reads and writes while fixes are fed, and how what a silence
/// left pending is dropped from it.
export type Feeder = { context: JobContext; dropPending(vehicleId: string): Promise<void> };

/// The engine's states and intervals in the database, as the live feed and a recompute keep them.
export const DB_FEEDER: Feeder = {
  context: jobContext,
  async dropPending(vehicleId) {
    for (const row of await db
      .select(columns(calcState))
      .from(calcState)
      .where(statesOf(vehicleId))) {
      const state = row.state as Partitioned;
      const open = Object.fromEntries(Object.entries(state).filter(([, part]) => part.openedAt));
      if (Object.keys(open).length === Object.keys(state).length) continue;
      await db
        .update(calcState)
        .set({ state: open })
        .where(and(eq(calcState.deviceKey, row.deviceKey), eq(calcState.name, row.name)));
    }
  },
};

/**
 * Closes what a silence ends, and answers the ends that closing made. The sweeper closes every
 * open interval whose last activity is further back than its calculator allows, as if one more
 * message had come just before `at`; what is left pending is dropped, since a condition that
 * began before the silence does not continue after it.
 * A unit may stand still inside a trip for longer than its gap, so the sweep goes at least that
 * long past the last fix before the silence: the gap ends the trip whatever the still time.
 */
async function closeBefore(
  vehicleId: string,
  ident: string,
  at: Date,
  last: Date | undefined,
  still: number,
  feeder: Feeder,
): Promise<Transition[]> {
  const one: JobContext = {
    ...feeder.context,
    devices: {
      ...feeder.context.devices,
      tracked: async () => [{ deviceId: vehicleId, tenantId: TENANT, ident }],
    },
  };
  const past = last ? last.getTime() + still + 1 : 0;
  const swept = await new IntervalSweeper(one).sweep(new Date(Math.max(at.getTime() - 1, past)));
  await feeder.dropPending(vehicleId);
  return swept.transitions;
}

/// One unit's fixes cut wherever the unit was silent for its gap: a run before each cut.
function runsOf(messages: NormalizedMessage[], prior: Fix | undefined, gap: number) {
  const runs: NormalizedMessage[][] = [[]];
  let previous = prior?.at.getTime();
  for (const message of messages) {
    const at = message.timestamp.getTime();
    if (previous !== undefined && at - previous >= gap) runs.push([]);
    runs[runs.length - 1]?.push(message);
    previous = at;
  }
  return runs;
}

/// One unit's fixes through the engine, closing what each silence between them ended, and the
/// transitions they made.
export async function feedVehicle(
  entry: VehicleMessages,
  prior: Fix | undefined,
  settings: TripSettings,
  feeder: Feeder = DB_FEEDER,
): Promise<Transition[]> {
  const gap = gapMs(settings);
  const runs = runsOf(dropJumps(entry.messages, prior, gap), prior, gap);
  const made: Transition[] = [];
  let last = prior?.at;
  for (const [i, run] of runs.entries()) {
    const first = run[0];
    if (!first) continue;
    if (i > 0 && first.ident)
      made.push(
        ...(await closeBefore(
          entry.vehicleId,
          first.ident,
          first.timestamp,
          last,
          stillMs(settings),
          feeder,
        )),
      );
    made.push(...(await throughEngine([{ ...entry, messages: run }], feeder)));
    last = run.at(-1)?.timestamp;
  }
  return made;
}

export async function lastFixBefore(ident: string, at: Date): Promise<Fix | undefined> {
  return (
    await db
      .select({ at: telemetry.at, lat: telemetry.lat, lon: telemetry.lon })
      .from(telemetry)
      .where(and(eq(telemetry.ident, ident), eq(telemetry.valid, true), lt(telemetry.at, at)))
      .orderBy(desc(telemetry.at))
      .limit(1)
  )[0];
}

/// Each unit's recompute still waiting for the sweep or under way, by unit.
export async function pendingReplays(vehicleIds: string[]): Promise<Map<string, Pending>> {
  if (vehicleIds.length === 0) return new Map();
  const rows = await db
    .select({ deviceKey: calcState.deviceKey, state: calcState.state })
    .from(calcState)
    .where(and(inArray(calcState.deviceKey, vehicleIds), eq(calcState.name, REPLAY)));
  return new Map(rows.map((row) => [row.deviceKey, row.state as Pending]));
}

/**
 * Asks the next sweep to recompute the unit from `from`; two asks keep the earlier moment. A
 * recompute under way reads every fix from its next chunk on, so a fix there joins it by itself. One
 * behind that was never fed, and the states have moved past it, so the recompute starts again from
 * it: from what was open then, which keeps what the chunks before it wrote.
 */
export async function requestReplay(
  vehicleId: string,
  from: Date,
  notFed?: [Date, Date],
): Promise<void> {
  const waiting = (await pendingReplays([vehicleId])).get(vehicleId);
  const unheard = notFed ? withUnheard(waiting, ...notFed) : waiting?.unheard;
  if (waiting && ahead(waiting, from)) {
    if (unheard !== waiting.unheard) await savePending([[vehicleId, { ...waiting, unheard }]]);
    return;
  }
  const { reached, failures, began, live, liveFrom } = waiting ?? {};
  const askedAt = waiting?.askedAt ?? new Date().toISOString();
  const asked = { from: from.toISOString(), ask: newId(), askedAt };
  const state: Pending = { ...asked, reached, failures, began, live, liveFrom, unheard };
  await db
    .insert(calcState)
    .values({ deviceKey: vehicleId, name: REPLAY, state, updatedAt: turnedAt() })
    .onConflictDoUpdate({
      target: [calcState.deviceKey, calcState.name],
      set: { state, updatedAt: turnedAt() },
    });
}

/**
 * The fixes a batch brought, through the engine, and the transitions they made. A unit's fixes
 * that are older than its last stored one, or old enough that the sweeper may have closed what
 * they continue, are not fed on top of the state that came after them: the unit is recomputed
 * instead, on the next sweep.
 *
 * The caller runs it inside `serially`, in the same turn as the write that produced `prior`.
 */
export async function feed(
  perVehicle: VehicleMessages[],
  prior: Map<string, Fix>,
  now = new Date(),
): Promise<Transition[]> {
  const ids = perVehicle.map((entry) => entry.vehicleId);
  const [waiting, trips] = await Promise.all([pendingReplays(ids), tripsOf(ids)]);
  /// Units whose fixes run without a silence go through the engine together: it reads and writes
  /// their states in one call each, where a call per unit would cost a dozen round trips apiece.
  const together: VehicleMessages[] = [];
  const made: Transition[] = [];
  const judged: [string, Pending, Date?, Date?][] = [];
  for (const entry of perVehicle) {
    const first = entry.messages[0];
    const newest = entry.messages.at(-1)?.timestamp;
    if (!first || !newest) continue;
    const notFed: [Date, Date] = [first.timestamp, newest];
    /// A unit whose recompute has begun is left to it: its fixes are stored, and the recompute
    /// reads them. One still waiting to begin is fed as usual, so its alerts are not held back
    /// until the sweep, and the row learns how far the live feed judged (`live`).
    const pending = waiting.get(entry.vehicleId);
    if (pending?.began || pending?.next !== undefined) {
      await requestReplay(entry.vehicleId, first.timestamp, notFed);
      continue;
    }
    const settings = trips.get(entry.vehicleId) ?? TRIP_DEFAULTS;
    const gap = gapMs(settings);
    const still = stillMs(settings);
    const before = prior.get(first.ident ?? '');
    const late = before && first.timestamp <= before.at;
    const swept =
      before &&
      before.at.getTime() < now.getTime() - gap - still &&
      first.timestamp.getTime() - before.at.getTime() < gap;
    if (late) await requestReplay(entry.vehicleId, first.timestamp, notFed);
    else if (swept)
      await requestReplay(entry.vehicleId, new Date(before.at.getTime() - still), notFed);
    else {
      const kept = dropJumps(entry.messages, before, gap);
      const runs = runsOf(kept, before, gap);
      if (pending) judged.push([entry.vehicleId, pending, kept.at(-1)?.timestamp, first.timestamp]);
      const [run] = runs;
      if (runs.length === 1 && run?.[0]?.ident) together.push({ ...entry, messages: run });
      else if (runs.length > 1) made.push(...(await feedVehicle(entry, before, settings)));
    }
  }
  if (together.length > 0) made.push(...(await throughEngine(together)));
  /// After the engine took them; what a failed feed or a dropped jump left, the recompute judges.
  await savePending(judged);
  return made;
}
