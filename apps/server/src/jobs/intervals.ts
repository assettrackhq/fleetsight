// The engine's timer jobs over our database: recomputes, stale interval sweeps and silence
// detection.

import { and, eq } from 'drizzle-orm';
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
  alertSlug,
  alertsFor,
  DB_FEEDER,
  gapMs,
  type HeardRow,
  isHeard,
  jobContext,
  pendingReplays,
  runReplays,
  serially,
  staleHeardSlugs,
  TRIP_DEFAULTS,
  threadFeeder,
  tripsOf,
} from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { currentOrg } from '../db/org.js';
import { calcState } from '../db/schema.js';
import { fireTransitions } from '../domain/alerts/index.js';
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
async function sweepByGap(now: Date): Promise<SweepResult> {
  const all = await jobContext.devices.tracked();
  const ids = all.map((one) => one.deviceId);
  const [pending, trips, covering] = await Promise.all([
    pendingReplays(ids),
    tripsOf(ids),
    alertsFor(ids),
  ]);
  const heard = new Map<string, Set<string>>();
  const heardRows = new Map<string, HeardRow[]>();
  for (const [id, rows] of covering) {
    const mine = rows.filter(isHeard);
    if (mine.length > 0) {
      heard.set(id, new Set(mine.map((row) => alertSlug(row.id))));
      heardRows.set(id, mine);
    }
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
    const pendingDevices = devices.filter(
      (one) => !hiding.has(one.deviceId) && heardRows.has(one.deviceId),
    );
    if (pendingDevices.length > 0) {
      const names = [
        ...new Set(
          pendingDevices.flatMap((one) =>
            (heardRows.get(one.deviceId) ?? []).map((row) => `interval:${alertSlug(row.id)}`),
          ),
        ),
      ];
      const states = await jobContext.states.getBatch<unknown>(
        names,
        pendingDevices.map((one) => one.deviceId),
      );
      for (const one of pendingDevices) {
        const stale = staleHeardSlugs(
          heardRows.get(one.deviceId) ?? [],
          now,
          gap,
          states.get(one.deviceId),
        );
        if (stale.size > 0)
          await DB_FEEDER.dropPending(
            one.deviceId,
            new Set([...stale].map((slug) => `interval:${slug}`)),
          );
      }
    }
    const base: JobContext = {
      ...jobContext,
      devices: { ...jobContext.devices, tracked: async () => devices },
    };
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

/// The monitor is stateless between runs, so it is built once here rather than per tick.
const monitor = new ConnectivityMonitor(jobContext);

export async function runSweeps(
  now = new Date(),
): Promise<{ replayed: number; sweep: SweepResult; connectivity: ConnectivityResult }> {
  /// One at a time, and behind any batch the engine is still on: all three write the same units'
  /// states and intervals. The sweep stands a silence behind the clock, so a batch that is merely
  /// late still lands in the trip it belongs to rather than after a trip the sweep has closed.
  /// A recompute takes its own turns of the queue, a chunk each, so batches go between them. One that
  /// cannot even start must not stop the sweeps behind it: they close the trips of every other unit.
  const replayed = await runReplays(now).catch((err: unknown) => {
    failed('recomputes not run', err);
    return 0;
  });
  return serially(async () => {
    const sweep = await sweepByGap(now);
    const connectivity = await monitor.run(now);
    await fireTransitions(
      [...sweep.transitions, ...connectivity.transitions],
      now,
      await lastSweep(now),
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
