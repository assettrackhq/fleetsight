// Where the heard thread of a recompute starts, and which of its intervals are rewritten: what
// `replayStart.ts` finds for the placed calculators, for alerts each with a silence of its own.
import { limits } from '../../config/limits.js';
import type { AlertRow } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { alertSlug } from './alerts.js';
import { engineContextIn } from './context.js';
import { type Cuts, cutKey } from './cuts.js';
import { lastFixBefore, type Partitioned } from './feed.js';
import { feedHeard, quietAt, silenceOf } from './heard.js';
import { storedMessages } from './heardReads.js';
import { memoryFeeder } from './memory.js';
import { heardRows } from './message.js';
import { bareOf, episodes, type Page, pagesBefore, timeOf } from './replayPages.js';
import { threadFeeder, unplaceJumps } from './thread.js';
import { gapMs } from './tripSettings.js';
import { pauses, type Unit } from './zoneMemory.js';

export type HeardPlan = { start: Date; cuts: Cuts };

/// What the unit's heard alerts would hold open after the page's messages, by the state's name, from
/// calculators that open at the first message their condition holds on.
async function statesAfter(
  unit: Unit,
  rows: AlertRow[],
  page: Page,
  pause: () => Promise<void>,
  run: RunSettings | undefined,
): Promise<Map<string, Partitioned>> {
  const profile = (await engineContextIn(run).profiles('calculators', [unit.id])).get(unit.id);
  const first = page.fixes[0];
  if (!profile || !first) return new Map();
  const memory = memoryFeeder(bareOf(profile));
  const entry = { vehicleId: unit.id, organizationId: unit.id };
  const { replayChunk } = limits.units;
  /// Read as an alert's test reads them, which leaves the live feed's memories alone.
  const { engineInputs } = await import('../../domain/ingest/index.js');
  let prior = await lastFixBefore(unit.ident, first.timestamp);
  for (let i = 0; i < page.fixes.length; i += replayChunk) {
    await pause();
    const chunk = { ...entry, messages: page.fixes.slice(i, i + replayChunk) };
    const [read] = await engineInputs([chunk], undefined, rows, undefined, undefined, true);
    const messages = unplaceJumps(read?.messages ?? [], prior, gapMs(unit.settings));
    await feedHeard(chunk, messages, rows, unit.settings, (slugs) =>
      threadFeeder(memory, (_id, slug) => slugs.has(slug), true),
    );
    const next = page.fixes[i + replayChunk];
    if (next) prior = await lastFixBefore(unit.ident, next.timestamp);
  }
  const names = rows.map((row) => `interval:${alertSlug(row.id)}`);
  const kept = await memory.context.states.getBatch<Partitioned>(names, [unit.id]);
  return kept.get(unit.id) ?? new Map();
}

/**
 * The start of the heard thread from `asked`. An episode that ended its silence before `asked` cannot
 * change, so each alert is rewritten from the begin of the episode it has open there, or from `asked`
 * with none, and the thread reads from the earliest of them.
 *
 * What is open is found by feeding the newest page of messages before `asked` in memory, since the
 * stored intervals lack what was pending or dropped. An episode that began within its alert's
 * silence of the page's edge may have begun before it: it is looked up among the stored ones, then in
 * a longer page, and past the longest the whole history from `floor` is read.
 */
export async function planHeard(
  unit: Unit,
  rows: AlertRow[],
  asked: Date,
  floor: Date,
  was: Cuts | undefined,
  run?: RunSettings,
): Promise<HeardPlan> {
  const gap = gapMs(unit.settings);
  const silences = new Map(rows.map((row) => [alertSlug(row.id), silenceOf(row, gap)]));
  const longest = Math.max(gap, ...silences.values());
  const read = async (at: Date, most: number) =>
    heardRows(await storedMessages.before(unit.ident, at, most)).map((m) => ({
      ...m,
      deviceId: unit.id,
    }));
  /// A start still pending but quiet for longer than its silence holds nothing: the feed drops it at
  /// the next message.
  const lapsed = (slug: string, part: Partitioned[string]) =>
    !part.openedAt && quietAt(part, asked, silences.get(slug) ?? gap);

  const pause = pauses();
  for await (const page of pagesBefore(read, pause, asked, floor)) {
    const edge = page.fixes[0] ? timeOf(page.fixes[0]) : asked.getTime();
    if (!page.whole && asked.getTime() - edge <= longest) continue;
    const states = await statesAfter(unit, rows, page, pause, run);
    const cuts = new Map<string, number>();
    const unknown = new Set<string>();
    for (const [slug, silence] of silences)
      for (const [partition, part] of Object.entries(states.get(`interval:${slug}`) ?? {})) {
        if (!part.openedAt || quietAt(part, asked, silence)) continue;
        const begin = Date.parse(part.openedAt);
        cuts.set(cutKey(slug, partition), begin);
        if (!page.whole && begin - edge <= silence) unknown.add(cutKey(slug, partition));
      }
    for (const one of await episodes(unit.id, new Date(edge), asked, was, lapsed)) {
      const cut = cuts.get(one.key) ?? asked.getTime();
      if (!silences.has(one.slug) || one.begin > cut || one.end < cut) continue;
      cuts.set(one.key, one.begin);
      unknown.delete(one.key);
    }
    if (unknown.size > 0) continue;

    const kept = (at: number) => new Date(Math.max(at, floor.getTime()));
    return {
      start: kept(Math.min(asked.getTime(), ...cuts.values())),
      cuts: {
        from: asked.toISOString(),
        open: Object.fromEntries([...cuts].map(([key, at]) => [key, kept(at).toISOString()])),
      },
    };
  }
  return { start: floor, cuts: { from: floor.toISOString(), open: {} } };
}
