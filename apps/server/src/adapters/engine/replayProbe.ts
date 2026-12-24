// A hole is tried in memory before its intervals are dropped. The engine and its states survive
// between turns, so the try is as chunked as the recompute it permits.
import type { AlertRow } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { failed } from '../../infra/log.js';
import { alertSlug } from './alerts.js';
import type { Feeder, Pending } from './feed.js';
import { jobContextIn } from './jobContext.js';
import { memoryFeeder } from './memory.js';
import type { Hole } from './replayHole.js';
import { isPast } from './replayHole.js';
import { forgetSpans } from './spans.js';
import { type Thread, threadFeeder } from './thread.js';

type Prepared = { pending: Pending; feeder: Feeder };
type Probe = Prepared & { at: Date; passed: boolean };
type Attempt = {
  key: string;
  probes: Map<string, Probe>;
  failures: Map<string, unknown>;
};
const probes = new Map<string, Attempt>();

/// The same calculators as the thread's real feeder, but states and intervals live in this process.
export async function memoryStart(
  run: RunSettings,
  vehicleId: string,
  rows: AlertRow[],
  thread: Thread,
): Promise<Feeder> {
  const context = jobContextIn(run);
  const profile = (await context.profiles('calculators', [vehicleId])).get(vehicleId);
  if (!profile) throw new Error('the unit has no calculators');
  const slugs = new Set(rows.map((row) => alertSlug(row.id)));
  const keep = (_id: string, slug: string) => slugs.has(slug) === (thread === 'heard');
  return threadFeeder(memoryFeeder(profile), keep, thread === 'heard');
}

/// `at` is the start bounded by retention; `requested` is the original candidate the hole needs.
type AroundStart = { at: Date; requested: Date };

/// Failed and unfinished candidates belong to this ask, not to one sweep. Entries whose logical
/// candidate vanished are obsolete even when the ask is unchanged.
function attemptFor(
  vehicleId: string,
  thread: Thread,
  key: string,
  starts: AroundStart[],
): Attempt {
  const previous = probes.get(vehicleId);
  const current =
    previous?.key === key
      ? previous
      : { key, probes: new Map<string, Probe>(), failures: new Map<string, unknown>() };
  probes.set(vehicleId, current);
  if (previous !== current) forgetSpans(vehicleId, thread === 'heard' ? 'heard' : 'replay');
  const wanted = new Set(starts.map(({ requested }) => requested.toISOString()));
  for (const key of current.probes.keys()) if (!wanted.has(key)) current.probes.delete(key);
  for (const key of current.failures.keys()) if (!wanted.has(key)) current.failures.delete(key);
  return current;
}

/// Feeds one chunk into the candidate retained for this ask. Its original requested start is the
/// cache identity: an advancing retention floor changes `at`, but not work already read.
async function feedHoleProbe(
  attempt: Attempt,
  candidate: AroundStart,
  hole: Hole,
  cursor: (pending: Pending) => { next?: string; after?: boolean },
  prepare: (at: Date) => Promise<Prepared>,
  feed: (pending: Pending, feeder: Feeder) => Promise<Pending | undefined>,
): Promise<Probe> {
  const key = candidate.requested.toISOString();
  let probe = attempt.probes.get(key);
  if (!probe) {
    probe = { at: candidate.at, passed: false, ...(await prepare(candidate.at)) };
    attempt.probes.set(key, probe);
  }
  try {
    const row = await feed(probe.pending, probe.feeder);
    if (!row || isPast(hole, cursor(row))) probe.passed = true;
    else probe.pending = row;
    return probe;
  } catch (err) {
    /// The feeder holds mutable lane, trip and thread states. Replaying the old cursor through its
    /// partially advanced state would compute wrong intervals, so a failed try is prepared afresh.
    attempt.probes.delete(key);
    throw err;
  }
}

export function forgetHoleProbe(vehicleId: string): void {
  probes.delete(vehicleId);
}

type Around<P> = {
  cursor: (pending: Pending) => { next?: string; after?: boolean };
  plan: (start: Date) => Promise<P>;
  dry: (plan: P) => Promise<Prepared>;
  feed: (pending: Pending, feeder: Feeder) => Promise<Pending | undefined>;
  proved: (at: Date, requested: Date) => Pending;
};

/// Candidates with the same retention-bounded start are one attempt. Two chunks are every turn's
/// budget; exhausting it defers rather than records a failure. Only after every candidate has
/// failed does its error count toward giving up. A passed candidate may rewrite the hole.
export async function aroundHole<P>(
  vehicleId: string,
  thread: Thread,
  hole: Hole,
  candidates: AroundStart[],
  pending: Pending,
  work: Around<P>,
): Promise<Pending> {
  const starts = candidates.filter(
    ({ at }, i, all) => all.findIndex((one) => one.at.getTime() === at.getTime()) === i,
  );
  let chunks = 0;
  const key = JSON.stringify([thread, pending.ask, hole]);
  const attempt = attemptFor(vehicleId, thread, key, starts);
  for (const candidate of starts) {
    const { requested } = candidate;
    const candidateKey = requested.toISOString();
    if (attempt.failures.has(candidateKey)) continue;
    if (chunks === 2) return pending;
    chunks += 1;
    let probe: Probe;
    try {
      probe = await feedHoleProbe(
        attempt,
        candidate,
        hole,
        work.cursor,
        async (at) => {
          const planned = await work.plan(at);
          return work.dry(planned);
        },
        work.feed,
      );
    } catch (err) {
      forgetSpans(vehicleId, thread === 'heard' ? 'heard' : 'replay');
      failed('recompute of a unit around its hole', err, {
        vehicleId,
        thread,
        from: candidate.at.toISOString(),
      });
      attempt.failures.set(candidateKey, err);
      continue;
    }
    if (!probe.passed) return pending;

    forgetHoleProbe(vehicleId);
    forgetSpans(vehicleId, thread === 'heard' ? 'heard' : 'replay');
    /// The feeder retains earlier state and cursor; the durable plan still respects today's floor.
    return work.proved(new Date(Math.max(probe.at.getTime(), candidate.at.getTime())), requested);
  }
  throw [...attempt.failures.values()].at(-1);
}
