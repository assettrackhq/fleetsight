// What the engine is fed and in what order: fixes cleaned of jumps, a silence that ends whatever was
// open before it, and a recompute when a batch arrives after the fixes that followed it.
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
import { engineContext, TENANT } from './context.js';
import { jobContext } from './jobContext.js';
import type { VehicleMessages } from './message.js';

export type Fix = { at: Date; lat: number; lon: number };

/// The engine's names for what it keeps per unit. The connectivity monitor keeps its own state under
/// the same prefix and writes intervals of its own, and neither is recomputed from fixes.
const STATES = 'interval:%';
const MONITOR_STATE = 'interval:connectivity-monitor';
export const MONITOR_TYPE = 'connectivity';
/// A recompute waiting for the next sweep, one row per unit, beside the engine's own states.
export const REPLAY = 'replay';
/**
 * A REPLAY row: the moment to recompute from, and once a recompute has begun, where its next chunk
 * starts: at `next`, or just after it with `after`. `held` says the fix at `next` was held back as a
 * possible jump and is read again, with one fix more so the chunk always moves on. `prior` is the
 * last fix kept before the chunk, read back by its time.
 *
 * `ask` names the ask, so a failure recorded late never lands on a newer one. `failedAt` is where
 * the chunk began that failed while feeding, which the row's `next` no longer says once it is reset.
 * `reached` is the furthest cursor any recompute of the unit got to, and `failures` counts the turns
 * that failed since: a chunk that goes past `reached` clears it, while chunks run again behind it,
 * after a restart or a new ask, do not, so a unit failing at one spot counts up whatever asks come
 * in and one that gets further clears the count. Both live as long as the row.
 */
export type Pending = {
  from: string;
  ask?: string;
  failedAt?: string;
  next?: string;
  after?: boolean;
  held?: boolean;
  prior?: string | null;
  reached?: string;
  failures?: number;
};

/// When a REPLAY row was last asked for or last had its turn: the order the next sweep takes them.
export const turnedAt = () => sql`clock_timestamp()`;

/// Whether a fix at `at` is still ahead of the recompute: its next chunk, or its start, reads it.
const ahead = (pending: Pending, at: Date) => {
  const edge = Date.parse(pending.next ?? pending.from);
  return pending.after ? at.getTime() > edge : at.getTime() >= edge;
};

const engine = new IntervalEngine(engineContext);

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

/// A long silence excuses any distance: the unit may have been carried, or driven with no fix.
function plausible(a: Fix, b: Fix): boolean {
  const ms = b.at.getTime() - a.at.getTime();
  if (ms >= limits.units.silenceEnds) return true;
  const km = haversineDistance(a.lat, a.lon, b.lat, b.lon) / 1000;
  return km <= (limits.units.jumpKmh * Math.max(ms, 1000)) / HOUR_MS;
}

/**
 * The fixes without the ones that jump. A fix too far from the last kept one is held back, and kept
 * only if the next agrees with it: then the unit was really there, and the fix before was the bad
 * one. A held fix nothing follows is dropped, so one bad fix costs at most one good one.
 */
export function dropJumps(messages: NormalizedMessage[], prior?: Fix): NormalizedMessage[] {
  const kept: NormalizedMessage[] = [];
  let last = prior;
  let held: NormalizedMessage | undefined;
  for (const message of messages) {
    const here = fixOf(message);
    if (!here) continue;
    const heldAt = held && fixOf(held);
    if (!last || plausible(last, here)) {
      kept.push(message);
    } else if (held && heldAt && plausible(heldAt, here)) {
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

/**
 * Closes what a silence ends. The sweeper closes every open interval whose last activity is further
 * back than its calculator allows, as if one more message had come just before `at`; what is left
 * pending is dropped, since a condition that began before the silence does not continue after it.
 */
async function closeBefore(vehicleId: string, ident: string, at: Date): Promise<void> {
  const one: JobContext = {
    ...jobContext,
    devices: {
      ...jobContext.devices,
      tracked: async () => [{ deviceId: vehicleId, tenantId: TENANT, ident }],
    },
  };
  await new IntervalSweeper(one).sweep(new Date(at.getTime() - 1));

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
}

/// One unit's fixes cut wherever the unit was silent long enough to end a trip: a run before each cut.
function runsOf(messages: NormalizedMessage[], prior?: Fix): NormalizedMessage[][] {
  const runs: NormalizedMessage[][] = [[]];
  let previous = prior?.at.getTime();
  for (const message of messages) {
    const at = message.timestamp.getTime();
    if (previous !== undefined && at - previous >= limits.units.silenceEnds) runs.push([]);
    runs[runs.length - 1]?.push(message);
    previous = at;
  }
  return runs;
}

/// One unit's fixes through the engine, closing what each silence between them ended.
export async function feedVehicle(entry: VehicleMessages, prior?: Fix): Promise<void> {
  const runs = runsOf(dropJumps(entry.messages, prior), prior);
  for (const [i, run] of runs.entries()) {
    const first = run[0];
    if (!first) continue;
    if (i > 0 && first.ident) await closeBefore(entry.vehicleId, first.ident, first.timestamp);
    await engine.process([{ ...entry, messages: run }]);
  }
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
export async function requestReplay(vehicleId: string, from: Date): Promise<void> {
  const waiting = (await pendingReplays([vehicleId])).get(vehicleId);
  if (waiting && ahead(waiting, from)) return;
  const { reached, failures } = waiting ?? {};
  const state: Pending = { from: from.toISOString(), ask: newId(), reached, failures };
  await db
    .insert(calcState)
    .values({ deviceKey: vehicleId, name: REPLAY, state, updatedAt: turnedAt() })
    .onConflictDoUpdate({
      target: [calcState.deviceKey, calcState.name],
      set: { state, updatedAt: turnedAt() },
    });
}

/**
 * The fixes a batch brought, through the engine. A unit's fixes that are older than its last stored
 * one, or old enough that the sweeper may have closed what they continue, are not fed on top of the
 * state that came after them: the unit is recomputed instead, on the next sweep.
 *
 * The caller runs it inside `serially`, in the same turn as the write that produced `prior`.
 */
export async function feed(
  perVehicle: VehicleMessages[],
  prior: Map<string, Fix>,
  now = new Date(),
): Promise<void> {
  const waiting = await pendingReplays(perVehicle.map((entry) => entry.vehicleId));
  /// Units whose fixes run without a silence go through the engine together: it reads and writes
  /// their states in one call each, where a call per unit would cost a dozen round trips apiece.
  const together: VehicleMessages[] = [];
  for (const entry of perVehicle) {
    const first = entry.messages[0];
    if (!first) continue;
    /// A unit being recomputed is left to it: its fixes are stored, and the recompute reads them.
    if (waiting.has(entry.vehicleId)) {
      await requestReplay(entry.vehicleId, first.timestamp);
      continue;
    }
    const before = prior.get(first.ident ?? '');
    const late = before && first.timestamp <= before.at;
    const swept =
      before &&
      before.at.getTime() < now.getTime() - limits.units.silenceEnds - limits.units.stillInTrip &&
      first.timestamp.getTime() - before.at.getTime() < limits.units.silenceEnds;
    if (late) await requestReplay(entry.vehicleId, first.timestamp);
    else if (swept)
      await requestReplay(
        entry.vehicleId,
        new Date(before.at.getTime() - limits.units.stillInTrip),
      );
    else {
      const runs = runsOf(dropJumps(entry.messages, before), before);
      const [run] = runs;
      if (runs.length === 1 && run?.[0]?.ident) together.push({ ...entry, messages: run });
      else if (runs.length > 1) await feedVehicle(entry, before);
    }
  }
  if (together.length > 0) await engine.process(together);
}
