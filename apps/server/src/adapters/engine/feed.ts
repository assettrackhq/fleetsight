// What the engine is fed and in what order: fixes cleaned of jumps, a silence that ends whatever was
// open before it, and a recompute when a batch arrives after the fixes that followed it.
import { and, desc, eq, gte, inArray, like, lt, min, ne } from 'drizzle-orm';
import {
  haversineDistance,
  IntervalEngine,
  IntervalSweeper,
  type JobContext,
  type NormalizedMessage,
  rowsToMessages,
} from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { DAY_MS, HOUR_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { calcState, interval, telemetry, vehicle } from '../../db/schema.js';
import { readSettings } from '../../domain/settings/index.js';
import { failed } from '../../infra/log.js';
import { engineContext, TENANT } from './context.js';
import { jobContext } from './jobContext.js';
import type { VehicleMessages } from './message.js';

export type Fix = { at: Date; lat: number; lon: number };

/// The engine's names for what it keeps per unit. The connectivity monitor keeps its own state under
/// the same prefix and writes intervals of its own, and neither is recomputed from fixes.
const STATES = 'interval:%';
const MONITOR_STATE = 'interval:connectivity-monitor';
const MONITOR_TYPE = 'connectivity';
/// A recompute waiting for the next sweep, one row per unit, beside the engine's own states.
const REPLAY = 'replay';
/// The far edge of a recompute: everything stored for the unit.
const ALWAYS = new Date('9999-12-31T00:00:00Z');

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

const fixOf = (m: NormalizedMessage): Fix | undefined =>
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
function statesOf(vehicleId: string) {
  return and(
    eq(calcState.deviceKey, vehicleId),
    like(calcState.name, STATES),
    ne(calcState.name, MONITOR_STATE),
  );
}

type Partitioned = Record<string, { openedAt?: string; pendingSince?: string }>;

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
async function feedVehicle(entry: VehicleMessages, prior?: Fix): Promise<void> {
  const runs = runsOf(dropJumps(entry.messages, prior), prior);
  for (const [i, run] of runs.entries()) {
    const first = run[0];
    if (!first) continue;
    if (i > 0 && first.ident) await closeBefore(entry.vehicleId, first.ident, first.timestamp);
    await engine.process([{ ...entry, messages: run }]);
  }
}

async function lastFixBefore(ident: string, at: Date): Promise<Fix | undefined> {
  return (
    await db
      .select({ at: telemetry.at, lat: telemetry.lat, lon: telemetry.lon })
      .from(telemetry)
      .where(and(eq(telemetry.ident, ident), eq(telemetry.valid, true), lt(telemetry.at, at)))
      .orderBy(desc(telemetry.at))
      .limit(1)
  )[0];
}

/// Each unit's recompute still waiting for the sweep, by unit.
async function pendingReplays(vehicleIds: string[]): Promise<Map<string, Date>> {
  if (vehicleIds.length === 0) return new Map();
  const rows = await db
    .select({ deviceKey: calcState.deviceKey, state: calcState.state })
    .from(calcState)
    .where(and(inArray(calcState.deviceKey, vehicleIds), eq(calcState.name, REPLAY)));
  return new Map(
    rows.map((row) => [row.deviceKey, new Date((row.state as { from: string }).from)]),
  );
}

/// Asks the next sweep to recompute the unit from `from`; two asks keep the earlier moment.
export async function requestReplay(vehicleId: string, from: Date): Promise<void> {
  const waiting = (await pendingReplays([vehicleId])).get(vehicleId);
  if (waiting && waiting <= from) return;
  const state = { from: from.toISOString() };
  await db
    .insert(calcState)
    .values({ deviceKey: vehicleId, name: REPLAY, state })
    .onConflictDoUpdate({ target: [calcState.deviceKey, calcState.name], set: { state } });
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
    else if (!waiting.has(entry.vehicleId)) {
      const runs = runsOf(dropJumps(entry.messages, before), before);
      const [run] = runs;
      if (runs.length === 1 && run?.[0]?.ident) together.push({ ...entry, messages: run });
      else if (runs.length > 1) await feedVehicle(entry, before);
    }
  }
  if (together.length > 0) await engine.process(together);
}

/// The earliest moment something the engine wrote or holds for the unit is still open at `at`, or
/// closed so shortly before it that a fix at `at` would have kept it going: a trip a silence closed
/// while the batches inside it were still on their way rejoins them.
async function reachBack(vehicleId: string, at: Date): Promise<Date> {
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
            gte(interval.end, new Date(from.getTime() - limits.units.stillInTrip)),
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

/**
 * Recomputes a unit from `from` on: the intervals that began since go, with every state the engine
 * holds, and the stored fixes are fed again from the start of whatever was still open then.
 *
 * Nothing before `floor` is touched: the fixes older than that may already be gone, and an interval
 * deleted for want of them could not be written again.
 *
 * note: the unit's fixes since the start are read into memory at once, at most `replayDays` of them;
 * the engine's own writes cannot join the deleting transaction, so a recompute that fails halfway
 * leaves the unit short until the next sweep, which retries it because its REPLAY row stays.
 */
async function replay(vehicleId: string, from: Date, floor: Date): Promise<void> {
  const unit = (
    await db.select({ ident: vehicle.ident }).from(vehicle).where(eq(vehicle.id, vehicleId))
  )[0];
  if (!unit?.ident) return;

  const reached = await reachBack(vehicleId, new Date(Math.max(from.getTime(), floor.getTime())));
  const start = new Date(Math.max(reached.getTime(), floor.getTime()));
  await db.transaction(async (tx) => {
    await tx
      .delete(interval)
      .where(
        and(
          eq(interval.vehicleId, vehicleId),
          ne(interval.type, MONITOR_TYPE),
          gte(interval.begin, start),
        ),
      );
    await tx.delete(calcState).where(statesOf(vehicleId));
  });

  const rows = await jobContext.telemetry.range(unit.ident, start, ALWAYS);
  const messages = rowsToMessages(rows).map((m) => ({ ...m, deviceId: vehicleId }));
  await feedVehicle(
    { vehicleId, organizationId: TENANT, messages },
    await lastFixBefore(unit.ident, start),
  );
}

/// Every recompute the batches asked for, each no further back than the shorter of `replayDays` and
/// the install's retention before `now`. A unit whose recompute fails keeps its row, for the next
/// sweep, and the others go on.
export async function runReplays(now = new Date()): Promise<number> {
  const asked = await db
    .select({ deviceKey: calcState.deviceKey, state: calcState.state })
    .from(calcState)
    .where(eq(calcState.name, REPLAY));
  if (asked.length === 0) return 0;
  const kept = (await readSettings()).retentionDays;
  /// A retention that reads as nothing would put the floor at `now` and drop every request unserved.
  const days = kept >= 1 ? Math.min(limits.units.replayDays, kept) : limits.units.replayDays;
  const floor = new Date(now.getTime() - days * DAY_MS);
  let done = 0;
  for (const row of asked) {
    try {
      const from = Date.parse((row.state as { from: string }).from);
      await replay(row.deviceKey, Number.isNaN(from) ? floor : new Date(from), floor);
      await db
        .delete(calcState)
        .where(and(eq(calcState.deviceKey, row.deviceKey), eq(calcState.name, REPLAY)));
      done += 1;
    } catch (err) {
      failed('recompute of a unit', err, { vehicleId: row.deviceKey });
    }
  }
  return done;
}
