// What the engine is fed and in what order: fixes cleaned of jumps, a silence that ends whatever was
// open before it, and a recompute when a batch arrives after the fixes that followed it.
import { and, desc, eq, inArray, like, lt, ne, sql } from 'drizzle-orm';
import {
  type AnalysisProfileKind,
  IntervalEngine,
  IntervalSweeper,
  type JobContext,
  type NormalizedMessage,
  type ResolvedProfile,
} from 'fleet-telematics-engine';
import { columns, db } from '../../db/client.js';
import { calcState, telemetry } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { TENANT } from './context.js';
import type { Cuts } from './cuts.js';
import { dropJumps, type Fix } from './fixJumps.js';
import { liveProgress } from './heldJumps.js';
import { jobContext, jobContextIn } from './jobContext.js';
import type { Transition, VehicleMessages } from './message.js';
import { gapMs, stillMs, type TripSettings } from './tripSettings.js';

/// The engine's names for what it keeps per unit. The connectivity monitor keeps its own state under
/// the same prefix and writes intervals of its own, and neither is recomputed from fixes.
export const STATES = 'interval:';
export const MONITOR_STATE = 'interval:connectivity-monitor';
export const MONITOR_TYPE = 'connectivity';
/// A recompute waiting for the next sweep, one row per unit, beside the engine's own states.
export const REPLAY = 'replay';
export type Unheard = [string, string][];
/// The heard thread's own cursor in a REPLAY row (`thread.ts`), its fields read as the row's are.
export type HeardState = {
  next?: string;
  after?: boolean;
  reached?: string;
  failures?: number;
  live?: string;
  liveFrom?: string;
  givenUp?: boolean;
  unheard?: Unheard;
  cuts?: Cuts;
  /// Where the heard thread starts over on its own, before it has a cursor there.
  from?: string;
  /// The candidate start whose memory probe let this thread rewrite its hole.
  holeStart?: string;
  /// The newest fix the thread heard, when no later fix had yet said whether it jumps.
  held?: string;
  /// Until the recompute begins, a message each alert hears up to its moment may continue an episode
  /// a sweep closed: the live feed leaves it to the recompute, or the episode would notify twice.
  heldUntil?: Record<string, string>;
};

/**
 * A REPLAY row: the moment to recompute from, and once a recompute has begun, where its next chunk
 * starts: at `next`, or just after it with `after`. `held` says the fix at `next` was held back as a
 * possible jump and is read again, with one fix more so the chunk always moves on. `prior` is the
 * last fix kept before the chunk, read back by its time.
 *
 * `ask` names the ask, so late failures stay on it; `askedAt` is its first ask, absent stays late.
 * `reached` is the furthest cursor any recompute of the unit got to, and `failures` counts the turns
 * that failed since: a chunk that goes past `reached` clears it, while chunks run again behind it,
 * after a restart or a new ask, do not, so a unit failing at one spot counts up whatever asks come
 * in and one that gets further clears the count. Both are the placed thread's, the heard thread
 * keeping its own, and live as long as the row.
 *
 * `began` is the moment a recompute dropped the unit's states from, so the live feed leaves the
 * unit to it from then on, even after an ask rewrites the row to start over. `cuts` is what it
 * rewrites (`cuts.ts`), kept as long to tell which states it made whole. `live` is the newest
 * message the live feed judged for the placed thread while the row waited to begin and `liveFrom`
 * the first, and `unheard` the batches it did not feed that lie at or before `live`: the recompute
 * acts only on messages the live feed did not judge (`judged.ts`). All live as long as the row.
 *
 * `heard` is the heard thread's own cursor, cuts and pair; `from` is the placed thread's start, and
 * the heard one's unless `heard` has its own. `givenUp` says that thread's failures ended it.
 * `heardOnly` says the placed thread has nothing to do: only the heard alerts are recomputed and
 * dropped, and the placed thread keeps feeding live. A row without it is a full one.
 *
 * `sweepRun` is the last successful sweep run that had already run when this full recompute first
 * crossed a missed sweep. The reset starts a new run, but a later sweep may close an end that this
 * row already held back when the old run could; keeping the bounded prior run beside the row keeps
 * that evidence until the row finishes.
 */
export type SweepRun = { at: string; since: string };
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
  givenUp?: boolean;
  began?: string;
  /// The candidate start whose memory probe let this recompute rewrite its hole.
  holeStart?: string;

  cuts?: Cuts;
  live?: string;
  liveFrom?: string;
  unheard?: Unheard;
  heard?: HeardState;
  heardOnly?: boolean;
  sweepRun?: SweepRun;
};

/// When a REPLAY row was last asked for or last had its turn: the order the next sweep takes them.
export const turnedAt = () => sql`clock_timestamp()`;

/// A new engine for every call: an engine compiles a unit's calculators the first time it sees the
/// unit and keeps them for its life, and a unit's calculators change with its settings and sensors.
export const throughEngine = async (
  batch: VehicleMessages[],
  feeder = DB_FEEDER,
): Promise<Transition[]> => {
  const scopes = feeder.driverFeeds ?? [];
  const names = new Map<string, string[]>();
  for (const { slugs } of scopes) {
    for (const [vehicleId, slugsOfUnit] of slugs) {
      names.set(vehicleId, [...(names.get(vehicleId) ?? []), ...slugsOfUnit]);
    }
  }
  const scoped = new Map([...names].map(([vehicleId, slugs]) => [vehicleId, new Set(slugs)]));
  /// Without this separation one false selector at a synthetic timestamp silently closes or splits
  /// an unrelated calculator. Each pass reads and commits its own states before the next begins.
  const passes = [
    {
      ...feeder,
      context: calculatorContext(
        feeder.context,
        (vehicleId, slug) => !scoped.get(vehicleId)?.has(slug),
      ),
    },
    ...scopes.map(({ feeder: own }) => own),
  ];
  const made: Transition[] = [];
  for (const pass of passes) {
    made.push(
      ...(await new IntervalEngine(pass.context).process(pass.annotate?.(batch) ?? batch))
        .transitions,
    );
  }
  return made;
};

export type DriverFeed = {
  slugs: ReadonlyMap<string, ReadonlySet<string>>;
  feeder: Feeder;
};

/// The unit's engine states, minus the monitor's.
export function statesOf(vehicleId: string) {
  return and(
    eq(calcState.deviceKey, vehicleId),
    like(calcState.name, `${STATES}%`),
    ne(calcState.name, MONITOR_STATE),
  );
}

export type Partitioned = Record<
  string,
  { openedAt?: string; pendingSince?: string; lastActiveAt?: string }
>;

/// Where the engine keeps what it reads and writes while fixes are fed, and how what a silence
/// left pending is dropped from it.
export type Feeder = {
  context: JobContext;
  dropPending(vehicleId: string, names?: ReadonlySet<string>): Promise<void>;
  annotate?(entries: VehicleMessages[]): VehicleMessages[];
  /// Real-independent driver evidence, with each scoped calculator in its own pass over real fixes.
  driverFeeds?: DriverFeed[];
};

/// A context with only the calculators `keep` selects, shared by thread and driver feed routing.
export function calculatorContext(
  context: JobContext,
  keep: (vehicleId: string, slug: string) => boolean,
): JobContext {
  return {
    ...context,
    async profiles<K extends AnalysisProfileKind>(kind: K, deviceIds: string[]) {
      const profiles = await context.profiles(kind, deviceIds);
      if (kind !== 'calculators') return profiles;
      const out = new Map<string, ResolvedProfile<K>>();
      for (const deviceId of deviceIds) {
        const profile = profiles.get(deviceId);
        if (!profile) continue;
        const config = Object.fromEntries(
          Object.entries(profile.config as Record<string, unknown>).filter(([slug]) =>
            keep(deviceId, slug),
          ),
        );
        out.set(deviceId, { ...profile, config } as unknown as ResolvedProfile<K>);
      }
      return out;
    },
  } as typeof context;
}

/// The feeder for one batch or sweep, with the zone it already read for its calculators' profiles.
export function feederIn(run?: RunSettings): Feeder {
  return run ? { ...DB_FEEDER, context: jobContextIn(run) } : DB_FEEDER;
}

/// The engine's states and intervals in the database, as the live feed and a recompute keep them.
export const DB_FEEDER: Feeder = {
  context: jobContext,
  async dropPending(vehicleId, names) {
    if (names && names.size === 0) return;
    const where = names
      ? and(statesOf(vehicleId), inArray(calcState.name, [...names]))
      : statesOf(vehicleId);
    for (const row of await db.select(columns(calcState)).from(calcState).where(where)) {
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

function oneDevice(feeder: Feeder, vehicleId: string, ident: string): JobContext {
  return {
    ...feeder.context,
    devices: {
      ...feeder.context.devices,
      tracked: async () => [{ deviceId: vehicleId, tenantId: TENANT, ident }],
    },
  };
}

/// Sweeps one unit at `at` through `feeder`'s calculators, without dropping pending state: the
/// alert's own state says which episodes went quiet.
export async function closeAt(
  vehicleId: string,
  ident: string,
  at: Date,
  feeder: Feeder,
): Promise<Transition[]> {
  return (await new IntervalSweeper(oneDevice(feeder, vehicleId, ident)).sweep(at)).transitions;
}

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
  const past = last ? last.getTime() + still + 1 : 0;
  const swept = await new IntervalSweeper(oneDevice(feeder, vehicleId, ident)).sweep(
    new Date(Math.max(at.getTime() - 1, past)),
  );
  await feeder.dropPending(vehicleId);
  return swept.transitions;
}

/// One unit's fixes cut wherever the unit was silent for its gap: a run before each cut.
export function runsOf(messages: NormalizedMessage[], prior: Fix | undefined, gap: number) {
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
  return (await liveProgress(vehicleIds)).waiting;
}
