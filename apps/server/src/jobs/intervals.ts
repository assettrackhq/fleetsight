// The engine's timer jobs over our database: recomputes, stale interval sweeps and silence
// detection.

import { and, eq } from 'drizzle-orm';
import {
  ConnectivityMonitor,
  type ConnectivityResult,
  IntervalSweeper,
  type SweepResult,
  type TrackedDevice,
} from 'fleet-telematics-engine';
import {
  ALL,
  gapMs,
  jobContextIn,
  type Pending,
  pendingReplays,
  REPLAY,
  runReplays,
  serially,
  TRIP_DEFAULTS,
  tripsOf,
} from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { currentOrg } from '../db/org.js';
import { calcState } from '../db/schema.js';
import { fireTransitions } from '../domain/alerts/index.js';
import { type RunSettings, readRunSettings } from '../domain/settings/index.js';
import { failed, log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

/// The sweeper leaves a unit with a recompute pending alone: its states stand at the recompute's
/// cursor, and closing what is open there would end a trip the next chunk continues. Each unit is
/// swept its own gap behind the clock, so the units are swept a gap at a time.
async function sweepByGap(now: Date, run?: RunSettings): Promise<SweepResult> {
  const ctx = jobContextIn(run);
  const all = await ctx.devices.tracked();
  const ids = all.map((one) => one.deviceId);
  const [pending, trips] = await Promise.all([pendingReplays(ids), tripsOf(ids)]);
  const byGap = new Map<number, TrackedDevice[]>();
  for (const one of all) {
    if (pending.has(one.deviceId)) continue;
    const gap = gapMs(trips.get(one.deviceId) ?? TRIP_DEFAULTS);
    byGap.set(gap, [...(byGap.get(gap) ?? []), one]);
  }
  const total: SweepResult = { vehiclesChecked: 0, intervalsWritten: 0, transitions: [] };
  for (const [gap, devices] of byGap) {
    const sweeper = new IntervalSweeper({
      ...ctx,
      devices: { ...ctx.devices, tracked: async () => devices },
    });
    const done = await sweeper.sweep(new Date(now.getTime() - gap));
    total.vehiclesChecked += done.vehiclesChecked;
    total.intervalsWritten += done.intervalsWritten;
    total.transitions.push(...done.transitions);
  }
  return total;
}

/// When the sweeps last ran, kept beside the engine's states so a restart still knows how long the
/// server was away; what the clock closes was found no earlier than that.
/// Keyed by organisation: the key is unique across the table, and each organisation sees only its
/// own row.
const lastSweepKey = () => ({ deviceKey: `sweep:${currentOrg()}`, name: 'sweep' });

async function lastSweep(now: Date): Promise<Date> {
  const key = lastSweepKey();
  const [row] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(and(eq(calcState.deviceKey, key.deviceKey), eq(calcState.name, key.name)));
  const at = (row?.state as { at?: string } | undefined)?.at;
  return at ? new Date(at) : new Date(now.getTime() - limits.units.sweepEvery);
}

export async function runSweeps(
  now = new Date(),
): Promise<{ replayed: number; sweep: SweepResult; connectivity: ConnectivityResult }> {
  const run = await readRunSettings();
  /// A sweep may find an old end only because a recompute held the unit back from earlier sweeps;
  /// the ask time tells which recomputes existed before the end would have closed. Read it before
  /// runReplays finishes the rows.
  const pending = await db
    .select({ deviceKey: calcState.deviceKey, state: calcState.state })
    .from(calcState)
    .where(eq(calcState.name, REPLAY));
  const askedAt = new Map<string, Date>();
  for (const { deviceKey, state } of pending) {
    const asked = (state as Pending).askedAt;
    const at = asked ? new Date(asked) : undefined;
    if (at && !Number.isNaN(at.getTime())) askedAt.set(deviceKey, at);
  }
  /// Alone and behind any batch the engine is still on: all three write the same units' states and
  /// intervals. The sweep stands a silence behind the clock, so a batch that is merely
  /// late still lands in the trip it belongs to rather than after a trip the sweep has closed.
  /// A recompute takes its own turns of the queue, a chunk each, so batches go between them. One that
  /// cannot even start must not stop the sweeps behind it: they close the trips of every other unit.
  const replayed = await runReplays(now, run).catch((err: unknown) => {
    failed('recomputes not run', err);
    return 0;
  });
  return serially(ALL, async () => {
    const sweep = await sweepByGap(now, run);
    /// The monitor is stateless between runs, so one for this sweep reads the zone the sweep read.
    const connectivity = await new ConnectivityMonitor(jobContextIn(run)).run(now);
    await fireTransitions(
      [...sweep.transitions, ...connectivity.transitions],
      now,
      await lastSweep(now),
      undefined,
      undefined,
      askedAt,
      run,
    );
    await db
      .insert(calcState)
      .values({ ...lastSweepKey(), state: { at: now.toISOString() } })
      .onConflictDoUpdate({
        target: [calcState.deviceKey, calcState.name],
        set: { state: { at: now.toISOString() }, updatedAt: new Date() },
      });
    return { replayed, sweep, connectivity };
  });
}

export const intervalJob: Job = {
  name: 'intervals',
  every: limits.units.sweepEvery,
  run: async () => {
    const done = await runSweeps();
    /// The engine reports silence intervals closed as `closed`; both names mean rows written.
    if (done.replayed || done.sweep.intervalsWritten || done.connectivity.closed) {
      log.info(done, 'intervals');
    }
  },
};
