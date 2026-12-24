// Where a recompute from a moment starts, and which intervals it rewrites, so that its result equals
// one over the unit's whole history without reading that history.
import { and, eq, gte, lt, ne } from 'drizzle-orm';
import {
  type EngineGeofenceShape,
  type NormalizedMessage,
  type ResolvedProfile,
  rowsToMessages,
} from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { calcState, interval } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { alertsFor } from './alerts.js';
import { partitionOf } from './alertZones.js';
import { engineContextIn } from './context.js';
import {
  type Feeder,
  feedVehicle,
  MONITOR_TYPE,
  type Partitioned,
  STATES,
  statesOf,
} from './feed.js';
import { agree, dropJumps, fixOf, plausible } from './fixJumps.js';
import { storedFixes } from './jobContext.js';
import { memoryFeeder } from './memory.js';
import type { Transition } from './message.js';
import { gapMs } from './tripSettings.js';
import {
  type Probe,
  pauses,
  type Unit,
  ZONE_MEMORY,
  type ZoneMemory,
  zonesAfter,
} from './zoneMemory.js';

/**
 * From when a recompute rewrites each calculator's intervals: `open` holds the begin of every
 * episode still open at the moment asked for, by `cutKey`, and every other calculator is rewritten
 * from `from`. The recompute feeds all of them from the earliest, so one with a later cut may begin
 * in the middle of an episode that is stored whole already: what it makes before its cut is let go.
 */
export type Cuts = { from: string; open: Record<string, string> };

export const cutKey = (type: string, partition: string) => `${type}:${partition}`;

const cutOf = (cuts: Cuts, type: string, partition: string): number =>
  Date.parse(cuts.open[cutKey(type, partition)] ?? cuts.from);

/// The feeder with the intervals that began before their calculator's cut not written.
export const writingFrom = (feeder: Feeder, cuts: Cuts): Feeder => ({
  ...feeder,
  context: {
    ...feeder.context,
    intervals: {
      ...feeder.context.intervals,
      write: (records) =>
        feeder.context.intervals.write(
          records.filter((r) => r.begin.getTime() >= cutOf(cuts, r.type, r.partition ?? '')),
        ),
    },
  },
});

/// The transitions at or after their calculator's cut. Nothing is open across a cut, so a start and
/// an end each stand on the same side of it as the episode they belong to.
export const madeFrom = (made: Transition[], cuts: Cuts): Transition[] =>
  made.filter(
    (t) =>
      t.timestamp.getTime() >= cutOf(cuts, t.type.replace(/:(start|end)$/, ''), partitionOf(t)),
  );

type Page = { fixes: NormalizedMessage[]; whole: boolean };

const timeOf = (m: NormalizedMessage) => m.timestamp.getTime();

/// The stored fixes before `at` and not before `floor`, oldest first: a sixteenth of a chunk of the
/// newest, since the stored episodes usually answer for the rest, then four times as many each time,
/// up to `replayLookBack`, read no more than a chunk at once. `whole` when none older is left out.
async function* pagesBefore({ unit, pause }: Probe, at: Date, floor: Date): AsyncGenerator<Page> {
  const { replayChunk, replayLookBack } = limits.units;
  let [fixes, whole]: [NormalizedMessage[], boolean] = [[], false];
  for (let most = Math.ceil(replayChunk / 16); ; most *= 4) {
    const size = Math.min(most, replayLookBack);
    while (!whole && fixes.length < size) {
      await pause();
      const take = Math.min(size - fixes.length, replayChunk);
      const rows = await storedFixes.before(unit.ident, fixes[0]?.timestamp ?? at, take);
      const older = rowsToMessages(rows.reverse())
        .map((m) => ({ ...m, deviceId: unit.id }))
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
function bareOf(profile: ResolvedProfile<'calculators'>): ResolvedProfile<'calculators'> {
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

/**
 * What the engine must remember to go on from the fix at `i` as if fed from the beginning; nothing
 * when the page does not tell. Two fixes in a row that agree leave the second as the last one kept,
 * whatever was kept or held back before them, and a silence keeps the fix after it.
 */
async function memoryAt(
  probe: Probe,
  { fixes, whole }: Page,
  i: number,
): Promise<ZoneMemory | undefined> {
  if (whole && i === 0) return {};
  const [older, prior, here] = [fixes[i - 2], fixes[i - 1], fixes[i]];
  const [a, b] = [older && fixOf(older), prior && fixOf(prior)];
  if (!here || !prior || !a || !b) return undefined;
  const gap = gapMs(probe.unit.settings);
  const agreed = plausible(a, b, gap);
  if (probe.zones.length > 0) return agreed ? zonesAfter(probe, prior) : undefined;
  return agreed || timeOf(here) - timeOf(prior) >= gap ? {} : undefined;
}

type Open = { key: string; begin: number; known: boolean };

/// What is open after the page's fixes, and the moment the page decides everything before; nothing
/// when the page is too short to tell. An episode is `known` when the page holds its beginning.
async function openAfter(
  probe: Probe,
  page: Page,
  profile: ResolvedProfile<'calculators'>,
  asked: Date,
): Promise<{ from: Date; open: Open[] } | undefined> {
  const { unit, pause } = probe;
  const { fixes, whole } = page;
  const enabled = Object.entries(profile.config).filter(([, one]) => one.isEnabled);
  const longest = Math.max(0, ...enabled.map(([, one]) => one.behavior.maxInactiveS));
  const [oldest, newest] = [fixes[0], fixes.at(-1)];
  const spans = oldest && newest ? timeOf(newest) - timeOf(oldest) : 0;
  if (!whole && spans <= longest * SECOND_MS) return undefined;
  let first = 0;
  let memory = await memoryAt(probe, page, first);
  while (!memory && first < fixes.length) {
    await probe.pause();
    memory = await memoryAt(probe, page, ++first);
  }
  const before = fixes[first - 1];
  const prior = before && fixOf(before);
  /// Read as an alert's test reads them, which leaves the live feed's memories alone.
  const { engineInputs } = await import('../../domain/ingest/index.js');
  const alerts = (await alertsFor([unit.id])).get(unit.id) ?? [];
  const entry = { vehicleId: unit.id, organizationId: unit.id };
  if (first >= fixes.length) return whole ? { from: asked, open: [] } : undefined;
  const { replayChunk } = limits.units;
  const gap = gapMs(unit.settings);
  const messages: NormalizedMessage[] = [];
  for (let i = first; i < fixes.length; i += replayChunk) {
    await pause();
    const chunk = { ...entry, messages: fixes.slice(i, i + replayChunk) };
    messages.push(...((await engineInputs([chunk], undefined, alerts))[0]?.messages ?? []));
  }
  const kept = dropJumps(messages, prior, gap);
  /// A fix held back at the end is kept or dropped by what follows it, so it is not decided yet.
  const tail = messages.at(-1);
  const from = tail && tail !== kept.at(-1) ? tail.timestamp : asked;

  /// What held before the first fix fed is over once the inactive window has passed since it.
  const [edge, end] = [kept[0], kept.at(-1)];
  const quiet = (until: number, windowS: number) =>
    whole || (edge !== undefined && until - timeOf(edge) > windowS * SECOND_MS);
  if (!end || !quiet(timeOf(end), longest)) return undefined;

  const feeder = await probe.feeder(memory);
  let last = prior;
  for (let i = 0, next = 0; i < kept.length; i = next) {
    await pause();
    next = Math.min(i + replayChunk, kept.length);
    /// Not cut after a fix that only the one following it made kept: it would be held back again.
    while (next < kept.length && !agree(kept[next - 2] ?? before, kept[next - 1], gap)) next++;
    await feedVehicle({ ...entry, messages: kept.slice(i, next) }, last, unit.settings, feeder);
    const end = kept[next - 1];
    last = end && fixOf(end);
  }
  const names = enabled.map(([slug]) => `interval:${slug}`);
  const states = (await feeder.context.states.getBatch<Partitioned>(names, [unit.id])).get(unit.id);
  const open = enabled.flatMap(([slug, { behavior }]) =>
    Object.entries(states?.get(`interval:${slug}`) ?? {}).flatMap(([partition, part]) => {
      if (!part.openedAt) return [];
      const begin = Date.parse(part.openedAt);
      const last = Date.parse(part.lastActiveAt ?? part.openedAt);
      /// One already past its longest duration is dropped when it closes, wherever it began.
      const most = behavior.maxDurationS;
      const dropped = most !== null && last - begin > most * SECOND_MS;
      const known = dropped || quiet(begin, behavior.maxInactiveS);
      return [{ key: cutKey(slug, partition), begin, known }];
    }),
  );
  return { from, open };
}

type Episode = { slug: string; key: string; begin: number; end: number };

/// The episodes stored or held for the unit that began before `from` and reach `since` or later,
/// latest first. A state a recompute under way made before its cut (`was`) began in the middle of
/// an episode, so its begin says nothing.
async function episodes(
  unitId: string,
  since: Date,
  from: Date,
  was: Cuts | undefined,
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
  const states = await db.select(columns(calcState)).from(calcState).where(statesOf(unitId));
  const held = states.flatMap((row) => {
    const slug = row.name.slice(STATES.length);
    return Object.entries(row.state as Partitioned).flatMap(([partition, part]) => {
      const begin = Date.parse(part.openedAt ?? part.pendingSince ?? '');
      const own = begin < from.getTime() && (!was || begin >= cutOf(was, slug, partition));
      return own
        ? [{ slug, key: cutKey(slug, partition), begin, end: Number.POSITIVE_INFINITY }]
        : [];
    });
  });
  return [...stored, ...held].sort((a, b) => b.begin - a.begin);
}

/// Where a recompute starts, what it rewrites and what the engine remembers of the zones there.
export type Plan = { start: Date; cuts: Cuts; memory: ZoneMemory };

/**
 * The start of a recompute from `asked`. The fixes before it did not change, so neither did any
 * episode that ended before it: only those open at `asked` are rewritten, each from its begin, and
 * the recompute reads from the earliest of them.
 *
 * What is open is found by feeding the newest page of fixes before `asked` to the engine in memory,
 * since the stored intervals lack what was pending or dropped for being short. An episode that began
 * before the page is looked up among the stored ones. One that is not there either, or a page over
 * which the unit's zones never settle, takes a longer page, and past the longest the whole history
 * from `floor`.
 */
export async function planStart(
  unit: Unit,
  asked: Date,
  floor: Date,
  was: Cuts | undefined,
  run?: RunSettings,
): Promise<Plan> {
  const everything = { start: floor, cuts: { from: floor.toISOString(), open: {} }, memory: {} };
  const context = engineContextIn(run);
  const profile = (await context.profiles('calculators', [unit.id])).get(unit.id);
  if (!profile) return everything;
  const zones: EngineGeofenceShape[] = (await context.geofences([unit.id])).get(unit.id) ?? [];
  const bare = bareOf(profile);
  const probe: Probe = {
    unit,
    zones,
    pause: pauses(),
    feeder: async (memory = {}) => {
      const { context, ...rest } = memoryFeeder(bare);
      const row = { deviceKey: unit.id, calculatorName: ZONE_MEMORY, state: memory };
      await context.states.setBatch([row]);
      const geofences = async () => new Map([[unit.id, zones]]);
      return { ...rest, context: { ...context, geofences } };
    },
  };

  for await (const page of pagesBefore(probe, asked, floor)) {
    const found = await openAfter(probe, page, profile, asked);
    if (!found) continue;
    const { from } = found;
    const cuts = new Map(found.open.map((one) => [one.key, one.begin]));
    const stored = new Set<string>();
    for (const one of await episodes(unit.id, page.fixes[0]?.timestamp ?? from, from, was)) {
      const cut = cuts.get(one.key) ?? from.getTime();
      if (!(one.slug in profile.config) || one.begin > cut || one.end < cut) continue;
      cuts.set(one.key, one.begin);
      stored.add(one.key);
    }
    if (found.open.some((one) => !one.known && !stored.has(one.key))) continue;

    const kept = (at: number) => new Date(Math.max(at, floor.getTime()));
    return {
      ...(await cleanStart(probe, kept(Math.min(from.getTime(), ...cuts.values())), floor)),
      cuts: {
        from: from.toISOString(),
        open: Object.fromEntries([...cuts].map(([key, at]) => [key, kept(at).toISOString()])),
      },
    };
  }
  return everything;
}

/// The latest fix at or before `at` the engine can be fed from, and what it remembers there.
async function cleanStart(probe: Probe, at: Date, floor: Date): Promise<Omit<Plan, 'cuts'>> {
  for await (const page of pagesBefore(probe, new Date(at.getTime() + 1), floor)) {
    for (let i = page.fixes.length - 1; i >= 0; i--) {
      await probe.pause();
      const memory = await memoryAt(probe, page, i);
      if (memory) return { start: page.fixes[i]?.timestamp ?? floor, memory };
    }
    if (page.whole) return { start: at, memory: {} };
  }
  return { start: floor, memory: {} };
}
