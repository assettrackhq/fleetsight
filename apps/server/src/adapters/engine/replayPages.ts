// What a recompute's start is looked for in: pages of stored messages before a moment, the unit's
// calculators without thresholds, and the episodes stored or held.
import { and, eq, gte, lt, ne } from 'drizzle-orm';
import type { NormalizedMessage, ResolvedProfile } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { calcState, interval } from '../../db/schema.js';
import { type Cuts, cutKey, cutOf } from './cuts.js';
import { MONITOR_TYPE, type Partitioned, STATES, statesOf } from './feed.js';

export type Page = { fixes: NormalizedMessage[]; whole: boolean };

export const timeOf = (m: NormalizedMessage) => m.timestamp.getTime();

/// Reads the newest messages of a unit before a moment, newest first, at most so many of them.
type ReadBefore = (at: Date, most: number) => Promise<NormalizedMessage[]>;

/// The stored messages before `at` and not before `floor`, oldest first: a sixteenth of a chunk of the
/// newest, since the stored episodes usually answer for the rest, then four times as many each time,
/// up to `replayLookBack`, read no more than a chunk at once. `whole` when none older is left out.
export async function* pagesBefore(
  read: ReadBefore,
  pause: () => Promise<void>,
  at: Date,
  floor: Date,
): AsyncGenerator<Page> {
  const { replayChunk, replayLookBack } = limits.units;
  let [fixes, whole]: [NormalizedMessage[], boolean] = [[], false];
  for (let most = Math.ceil(replayChunk / 16); ; most *= 4) {
    const size = Math.min(most, replayLookBack);
    while (!whole && fixes.length < size) {
      await pause();
      const take = Math.min(size - fixes.length, replayChunk);
      const older = (await read(fixes[0]?.timestamp ?? at, take))
        .reverse()
        .filter((m) => timeOf(m) >= floor.getTime());
      whole = older.length < take;
      fixes = [...older, ...fixes];
    }
    yield { fixes, whole };
    if (whole || size === replayLookBack) return;
  }
}

/// The unit's calculators with every threshold but the inactive window off: each run of the
/// condition is then one open state from its first fix, those the real ones would hold as pending
/// or drop when they close among them.
export function bareOf(profile: ResolvedProfile<'calculators'>): ResolvedProfile<'calculators'> {
  const config = Object.fromEntries(
    Object.entries(profile.config).map(([slug, one]) => [
      slug,
      {
        ...one,
        counters: [],
        behavior: {
          ...one.behavior,
          minActiveS: 0,
          maxActiveS: null,
          minDurationS: 0,
          maxDurationS: null,
          minDistanceKm: null,
        },
      },
    ]),
  );
  return { ...profile, config };
}

export type Episode = { slug: string; key: string; begin: number; end: number };

/// The episodes the unit's states hold, open or still pending. A state a recompute under way made
/// before its cut (`was`) began in the middle of an episode, so its begin says nothing.
export async function heldEpisodes(
  unitId: string,
  was: Cuts | undefined,
): Promise<{ slug: string; key: string; begin: number; part: Partitioned[string] }[]> {
  const states = await db.select(columns(calcState)).from(calcState).where(statesOf(unitId));
  return states.flatMap((row) => {
    const slug = row.name.slice(STATES.length);
    return Object.entries(row.state as Partitioned).flatMap(([partition, part]) => {
      const begin = Date.parse(part.openedAt ?? part.pendingSince ?? '');
      const own = !Number.isNaN(begin) && (!was || begin >= cutOf(was, slug, partition));
      return own ? [{ slug, key: cutKey(slug, partition), begin, part }] : [];
    });
  });
}

/// The episodes stored or held for the unit that began before `from` and reach `since` or later,
/// latest first. `lapsed` names a held state whose silence is over.
export async function episodes(
  unitId: string,
  since: Date,
  from: Date,
  was: Cuts | undefined,
  lapsed: (slug: string, part: Partitioned[string]) => boolean = () => false,
): Promise<Episode[]> {
  const rows = await db
    .select({
      type: interval.type,
      partition: interval.partitionKey,
      begin: interval.begin,
      end: interval.end,
    })
    .from(interval)
    .where(
      and(
        eq(interval.vehicleId, unitId),
        ne(interval.type, MONITOR_TYPE),
        lt(interval.begin, from),
        gte(interval.end, since),
      ),
    );
  const stored = rows.map((row) => ({
    slug: row.type,
    key: cutKey(row.type, row.partition),
    begin: row.begin.getTime(),
    end: row.end.getTime(),
  }));
  const held = (await heldEpisodes(unitId, was))
    .filter((one) => one.begin < from.getTime() && !lapsed(one.slug, one.part))
    .map(({ slug, key, begin }) => ({ slug, key, begin, end: Number.POSITIVE_INFINITY }));
  return [...stored, ...held].sort((a, b) => b.begin - a.begin);
}
