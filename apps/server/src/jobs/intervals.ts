// The engine's timer jobs over our database: recomputes, stale interval sweeps and silence
// detection.

import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  type AnalysisProfileKind,
  ConnectivityMonitor,
  type ConnectivityResult,
  IntervalSweeper,
  type JobContext,
  type ResolvedProfile,
  type SweepResult,
  type TrackedDevice,
} from 'fleet-telematics-engine';
import {
  ALL,
  alertSlug,
  alertsFor,
  gapMs,
  isHeard,
  jobContextIn,
  type Pending,
  pendingReplays,
  REPLAY,
  runReplays,
  type SweepRun,
  serially,
  TRIP_DEFAULTS,
  threadFeeder,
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

/// The sweeper's alert calculators measure silence from `now - gap`, so their own
/// `maxInactiveS` is lowered by that gap: the sweep closes at max(unit gap, ignoreUnderS) from
/// the state's last active message, live feeding keeps the alert's own `ignoreUnderS`.
function sweepContext(
  context: JobContext,
  gapS: number,
  heard: Map<string, Set<string>>,
): JobContext {
  return {
    ...context,
    async profiles<K extends AnalysisProfileKind>(
      kind: K,
      deviceIds: string[],
    ): Promise<Map<string, ResolvedProfile<K>>> {
      const profiles = await context.profiles(kind, deviceIds);
      if (kind !== 'calculators') return profiles;
      const out = new Map<string, ResolvedProfile<K>>();
      for (const [id, profile] of profiles) {
        const config = Object.fromEntries(
          Object.entries(profile.config as Record<string, unknown>).map(([slug, definition]) => {
            if (!heard.get(id)?.has(slug)) return [slug, definition];
            const one = definition as { behavior?: { maxInactiveS?: number } };
            return [
              slug,
              {
                ...one,
                behavior: {
                  ...(one.behavior ?? {}),
                  maxInactiveS: Math.max(0, (one.behavior?.maxInactiveS ?? 0) - gapS),
                },
              },
            ];
          }),
        );
        out.set(id, { ...profile, config } as unknown as ResolvedProfile<K>);
      }
      return out;
    },
  };
}

/// The sweeper leaves a unit with a full recompute pending alone: its states stand at the
/// recompute's cursor, and closing what is open there would end a trip the next chunk continues.
/// A heard-only row's placed thread is live, so only its heard alerts are hidden. Each unit is
/// swept its own gap behind the clock, so the units are swept a gap at a time.
async function sweepByGap(now: Date, run?: RunSettings): Promise<SweepResult> {
  const ctx = jobContextIn(run);
  const all = await ctx.devices.tracked();
  const ids = all.map((one) => one.deviceId);
  const [pending, trips, covering] = await Promise.all([
    pendingReplays(ids),
    tripsOf(ids),
    alertsFor(ids),
  ]);
  const heard = new Map<string, Set<string>>();
  for (const [id, rows] of covering) {
    const slugs = rows.filter(isHeard).map((row) => alertSlug(row.id));
    if (slugs.length > 0) heard.set(id, new Set(slugs));
  }
  const byGap = new Map<number, TrackedDevice[]>();
  const heardOnly = new Set<string>();
  for (const one of all) {
    const waiting = pending.get(one.deviceId);
    if (waiting && !waiting.heardOnly) continue;
    if (waiting?.heardOnly) heardOnly.add(one.deviceId);
    const gap = gapMs(trips.get(one.deviceId) ?? TRIP_DEFAULTS);
    byGap.set(gap, [...(byGap.get(gap) ?? []), one]);
  }
  const hiding = new Set([...heardOnly].filter((id) => heard.has(id)));
  const total: SweepResult = { vehiclesChecked: 0, intervalsWritten: 0, transitions: [] };
  for (const [gap, devices] of byGap) {
    const sweepAt = new Date(now.getTime() - gap);
    const base: JobContext = { ...ctx, devices: { ...ctx.devices, tracked: async () => devices } };
    const hidden = devices.some((one) => hiding.has(one.deviceId));
    const context = sweepContext(
      hidden
        ? threadFeeder(
            { context: base, dropPending: async () => {} },
            (id, slug) => !(hiding.has(id) && heard.get(id)?.has(slug)),
            true,
          ).context
        : base,
      gap / 1_000,
      heard,
    );
    const done = await new IntervalSweeper(context).sweep(sweepAt);
    total.vehiclesChecked += done.vehiclesChecked;
    total.intervalsWritten += done.intervalsWritten;
    total.transitions.push(...done.transitions);
  }
  return total;
}

/// When the sweeps last ran and the first successful sweep of their current uninterrupted run, kept
/// beside the engine's states so a restart still knows how long the server was away; what the clock
/// closes was found no earlier than the last sweep, and no cadence is assumed across missed sweeps.
/// Keyed by organisation: the key is unique across the table, and each organisation sees only its
/// own row.
const lastSweepKey = () => ({ deviceKey: `sweep:${currentOrg()}`, name: 'sweep' });

async function sweepEvidence(now: Date): Promise<{ last: Date; since: Date; prior?: SweepRun }> {
  const key = lastSweepKey();
  const [row] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(and(eq(calcState.deviceKey, key.deviceKey), eq(calcState.name, key.name)));
  const state = row?.state as { at?: string; since?: string } | undefined;
  const at = state?.at ? new Date(state.at) : undefined;
  const every = limits.units.sweepEvery;
  /// With no row yet, keep the old cadence fallback for `last`; this sweep is the run's first.
  if (!at) {
    const last = new Date(now.getTime() - every);
    return { last, since: now };
  }
  const since = new Date(state?.since ?? 0);
  const priorSince = state?.since && !Number.isNaN(since.getTime()) ? since : undefined;
  /// A gap past half again one cadence means at least one sweep did not run even when timer jitter
  /// lands the resumed tick just before two cadences; the current sweep starts a new run of
  /// successful sweeps, so earlier cadence points cannot be assumed to have run.
  const missed = now.getTime() - at.getTime() > every * 1.5;
  return {
    last: at,
    since: missed || Number.isNaN(since.getTime()) ? now : since,
    ...(missed && priorSince
      ? { prior: { at: at.toISOString(), since: priorSince.toISOString() } }
      : {}),
  };
}

export async function runSweeps(
  now = new Date(),
): Promise<{ replayed: number; sweep: SweepResult; connectivity: ConnectivityResult }> {
  const run = await readRunSettings();
  /// A sweep may find an old end only because a recompute held the unit back from earlier sweeps;
  /// the ask time tells which recomputes existed before the end would have closed. Read it before
  /// runReplays finishes the rows.
  const [pending, evidence] = await Promise.all([
    db
      .select({ deviceKey: calcState.deviceKey, state: calcState.state })
      .from(calcState)
      .where(eq(calcState.name, REPLAY)),
    sweepEvidence(now),
  ]);
  const askedAt = new Map<string, Date>();
  const sweepRuns = new Map<string, SweepRun>();
  const preserve: string[] = [];
  for (const { deviceKey, state } of pending) {
    const row = state as Pending;
    const asked = row.askedAt;
    const at = asked ? new Date(asked) : undefined;
    if (at && !Number.isNaN(at.getTime())) askedAt.set(deviceKey, at);
    if (row.heardOnly) continue;
    const kept = row.sweepRun ?? evidence.prior;
    if (!kept) continue;
    sweepRuns.set(deviceKey, kept);
    if (!row.sweepRun && evidence.prior) preserve.push(deviceKey);
  }
  if (preserve.length > 0 && evidence.prior)
    await db
      .update(calcState)
      .set({
        state: sql`jsonb_set(${calcState.state}, '{sweepRun}', ${JSON.stringify(evidence.prior)}::jsonb, true)`,
      })
      .where(
        and(
          eq(calcState.name, REPLAY),
          inArray(calcState.deviceKey, preserve),
          sql`${calcState.state}->'sweepRun' is null`,
        ),
      );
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
      evidence.last,
      undefined,
      undefined,
      askedAt,
      run,
      { since: evidence.since, runs: sweepRuns },
    );
    const state = { at: now.toISOString(), since: evidence.since.toISOString() };
    await db
      .insert(calcState)
      .values({ ...lastSweepKey(), state })
      .onConflictDoUpdate({
        target: [calcState.deviceKey, calcState.name],
        set: { state, updatedAt: new Date() },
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
