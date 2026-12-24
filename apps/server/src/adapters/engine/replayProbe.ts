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
type Probe = Prepared & { attempt: string; passed: boolean };
const probes = new Map<string, Map<string, Probe>>();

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

/// Feeds one chunk into the attempt retained for this ask, thread and hole. A candidate resumes
/// from its last good chunk rather than starting its history over; a new ask forgets old attempts.
async function feedHoleProbe(
  vehicleId: string,
  key: string,
  attempt: string,
  thread: Thread,
  hole: Hole,
  cursor: (pending: Pending) => { next?: string; after?: boolean },
  prepare: () => Promise<Prepared>,
  feed: (pending: Pending, feeder: Feeder) => Promise<Pending | undefined>,
): Promise<Probe> {
  let cache = probes.get(vehicleId);
  if (!cache) {
    cache = new Map();
    probes.set(vehicleId, cache);
  }
  let changed = false;
  for (const [old, probe] of cache)
    if (probe.attempt !== attempt) {
      cache.delete(old);
      changed = true;
    }
  /// An unfinished try also moves the sensor spans; a new ask must not read through its memory.
  if (changed) forgetSpans(vehicleId, thread === 'heard' ? 'heard' : 'replay');
  let probe = cache.get(key);
  if (!probe) {
    probe = { attempt, passed: false, ...(await prepare()) };
    cache.set(key, probe);
  }
  try {
    const row = await feed(probe.pending, probe.feeder);
    if (!row || isPast(hole, cursor(row))) probe.passed = true;
    else probe.pending = row;
    return probe;
  } catch (err) {
    /// The feeder holds mutable lane, trip and thread states. Replaying the old cursor through its
    /// partially advanced state would compute wrong intervals, so a failed try is prepared afresh.
    cache.delete(key);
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

/// `at` is the start bounded by retention; `requested` is the original candidate the hole needs.
type AroundStart = { at: Date; requested: Date };

/// Candidates with the same retention-bounded start are one attempt. The first, earliest request
/// decides how the hole is later settled. A failed candidate never gives another candidate fresh
/// chunks: two is the turn's whole budget, and only a passed candidate may rewrite the hole.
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
  let [error, chunks] = [undefined as unknown, 0];
  const attempt = JSON.stringify([thread, pending.ask, hole]);
  for (const { at, requested } of starts) {
    if (chunks === 2) throw error;
    chunks += 1;
    let probe: Probe;
    try {
      const key = JSON.stringify([attempt, at]);
      probe = await feedHoleProbe(
        vehicleId,
        key,
        attempt,
        thread,
        hole,
        work.cursor,
        async () => {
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
        from: at.toISOString(),
      });
      error = err;
      continue;
    }
    if (!probe.passed) return pending;

    forgetHoleProbe(vehicleId);
    forgetSpans(vehicleId, thread === 'heard' ? 'heard' : 'replay');
    return work.proved(at, requested);
  }
  throw error;
}
