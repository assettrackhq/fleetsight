// Where a recompute from a moment starts, and which intervals it rewrites, so that its result equals
// one over the unit's whole history without reading that history.
import {
  type EngineGeofenceShape,
  type NormalizedMessage,
  type ResolvedProfile,
  rowsToMessages,
} from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { alertsFor } from './alerts.js';
import { engineContextIn } from './context.js';
import { type Cuts, cutKey } from './cuts.js';
import { feedVehicle, type Partitioned } from './feed.js';
import { agree, dropJumps, fixOf, plausible } from './fixJumps.js';
import { storedFixes } from './jobContext.js';
import { memoryFeeder } from './memory.js';
import { bareOf, episodes, type Page, pagesBefore, timeOf } from './replayPages.js';
import { gapMs } from './tripSettings.js';
import {
  type Probe,
  pauses,
  type Unit,
  ZONE_MEMORY,
  type ZoneMemory,
  zonesAfter,
} from './zoneMemory.js';

const fixesOf = (unit: Unit) => async (at: Date, most: number) =>
  rowsToMessages(await storedFixes.before(unit.ident, at, most)).map((m) => ({
    ...m,
    deviceId: unit.id,
  }));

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
 * from `floor`. Only the calculators `keep` names are looked at: the heard alerts have a start of their
 * own (`heardStart.ts`).
 */
export async function planStart(
  unit: Unit,
  asked: Date,
  floor: Date,
  was: Cuts | undefined,
  run?: RunSettings,
  keep: (slug: string) => boolean = () => true,
): Promise<Plan> {
  const everything = { start: floor, cuts: { from: floor.toISOString(), open: {} }, memory: {} };
  const context = engineContextIn(run);
  const all = (await context.profiles('calculators', [unit.id])).get(unit.id);
  if (!all) return everything;
  const config = Object.fromEntries(Object.entries(all.config).filter(([slug]) => keep(slug)));
  const profile = { ...all, config };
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

  for await (const page of pagesBefore(fixesOf(unit), probe.pause, asked, floor)) {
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
  const after = new Date(at.getTime() + 1);
  for await (const page of pagesBefore(fixesOf(probe.unit), probe.pause, after, floor)) {
    for (let i = page.fixes.length - 1; i >= 0; i--) {
      await probe.pause();
      const memory = await memoryAt(probe, page, i);
      if (memory) return { start: page.fixes[i]?.timestamp ?? floor, memory };
    }
    if (page.whole) return { start: at, memory: {} };
  }
  return { start: floor, memory: {} };
}
