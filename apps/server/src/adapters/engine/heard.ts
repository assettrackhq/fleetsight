// The heard thread's alerts: each alert hears every message with a place or its sensor, and its
// silence is measured from the last message it heard, closed at the engine state's last active one.
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { SECOND_MS } from '../../config/time.js';
import type { AlertRow } from '../../db/schema.js';
import { alertSlug, hasAlertDriverScope, scopedAlert, sensorKey } from './alerts.js';
import { closeAt, type Feeder, throughEngine } from './feed.js';
import type { Transition, VehicleMessages } from './message.js';
import { gapMs, type TripSettings } from './tripSettings.js';

export type HeardRow = Pick<AlertRow, 'id' | 'trigger' | 'timing' | 'units'>;

type HeardGroup = {
  rows: HeardRow[];
  messages: NormalizedMessage[];
  threshold: number;
};

/// How long an alert's episode outlives the last message it heard: the unit's gap, or the alert's own
/// `ignoreUnderS` when that is longer.
export const silenceOf = (row: Pick<HeardRow, 'timing'>, gap: number): number =>
  Math.max(gap, row.timing.ignoreUnderS * SECOND_MS);

/// Each alert's held-until moments, keeping the later moment for an alert that appears in both.
export function mergeHeldUntil(
  ...maps: (Record<string, string> | undefined)[]
): Record<string, string> | undefined {
  const merged: Record<string, string> = {};
  for (const map of maps)
    for (const [slug, until] of Object.entries(map ?? {}))
      if (merged[slug] === undefined || until > merged[slug]) merged[slug] = until;
  return Object.keys(merged).length > 0 ? merged : undefined;
}

type HeardPart = { openedAt?: string; pendingSince?: string; lastActiveAt?: string };

/// Whether a heard alert takes this message: a placed message is heard, a placeless one only
/// when it carries the alert's sensor.
export function alertHears(row: Pick<HeardRow, 'trigger'>, message: NormalizedMessage): boolean {
  return (
    (message.lat !== null && message.lon !== null) ||
    row.trigger.kind !== 'sensor' ||
    message.rawData?.[sensorKey(row.trigger.sensor)] != null
  );
}

/**
 * The messages each heard alert of a unit hears: a placeless message without its sensor changes
 * nothing in that alert, while a fix or a message carrying the sensor is heard. Alerts sharing the
 * same messages and threshold (the unit gap or their own `ignoreUnderS`, whichever is longer)
 * share a group.
 */
function heardGroups(messages: NormalizedMessage[], rows: HeardRow[], gap: number): HeardGroup[] {
  const groups = new Map<string, { rows: HeardRow[]; keep: boolean[]; threshold: number }>();
  for (const row of rows) {
    const keep = messages.map((m) => alertHears(row, m));
    const threshold = silenceOf(row, gap);
    const key = `${keep.map((yes) => (yes ? '1' : '0')).join('')}|${threshold}`;
    const found = groups.get(key);
    if (found) found.rows.push(row);
    else groups.set(key, { rows: [row], keep, threshold });
  }
  return finishGroups(messages, groups);
}

function finishGroups(
  messages: NormalizedMessage[],
  groups: Map<string, { rows: HeardRow[]; keep: boolean[]; threshold: number }>,
): HeardGroup[] {
  return [...groups.values()].map(({ rows, keep, threshold }) => ({
    rows,
    messages: messages.filter((_, i) => keep[i]),
    threshold,
  }));
}

/// Only a scoped row pays for temporal evidence. A wholly ordinary heard thread neither awaits
/// evidence nor changes the grouping it used before driver attribution existed.
async function scopedHeardGroups(
  messages: NormalizedMessage[],
  rows: HeardRow[],
  gap: number,
  vehicleId: string,
  annotated: boolean,
): Promise<HeardGroup[]> {
  const { scopedHeardKeep } = await import('./driverEvidence.js');
  const groups = new Map<string, { rows: HeardRow[]; keep: boolean[]; threshold: number }>();
  for (const row of rows) {
    const hears = messages.map((message) => alertHears(row, message));
    /// An annotated pass retains negative driver evidence so the outgoing episode can close at its
    /// last selected activity. Without one, the same temporal filter selects the real messages.
    const evidence =
      hasAlertDriverScope(row.units) && (!annotated || !scopedAlert(row))
        ? await scopedHeardKeep(row.units, vehicleId, messages)
        : messages.map(() => true);
    const keep = messages.map((_, index) => hears[index] === true && evidence[index] === true);
    const threshold = silenceOf(row, gap);
    const key = `${keep.map((yes) => (yes ? '1' : '0')).join('')}|${threshold}`;
    const found = groups.get(key);
    if (found) found.rows.push(row);
    else groups.set(key, { rows: [row], keep, threshold });
  }
  return finishGroups(messages, groups);
}

/// One alert group's messages cut wherever the time since the last message the alert heard is
/// older than its threshold.
function heardRuns(messages: NormalizedMessage[], threshold: number): NormalizedMessage[][] {
  const runs: NormalizedMessage[][] = [];
  let run: NormalizedMessage[] = [];
  for (const message of messages) {
    const previous = run.at(-1);
    if (previous && message.timestamp.getTime() - previous.timestamp.getTime() > threshold) {
      runs.push(run);
      run = [];
    }
    run.push(message);
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/// Whether what an alert holds open or pending was last active longer than its silence before `at`.
export function quietAt(part: HeardPart, at: Date, silence: number): boolean {
  if (!part.openedAt && !part.pendingSince) return false;
  const last = Date.parse(part.lastActiveAt ?? part.pendingSince ?? part.openedAt ?? '');
  return !Number.isNaN(last) && at.getTime() - last > silence;
}

/// The alert slugs whose engine state is open or pending and whose own last message is older
/// than its threshold at `at`.
export function staleHeardSlugs(
  rows: HeardRow[],
  at: Date,
  gap: number,
  states: Map<string, unknown> | undefined,
): Set<string> {
  const stale = new Set<string>();
  for (const row of rows) {
    const slug = alertSlug(row.id);
    const state = states?.get(`interval:${slug}`) as Record<string, HeardPart> | undefined;
    if (Object.values(state ?? {}).some((part) => quietAt(part, at, silenceOf(row, gap))))
      stale.add(slug);
  }
  return stale;
}

async function readHeardStates(
  vehicleId: string,
  rows: HeardRow[],
  feeder: Feeder,
): Promise<Map<string, unknown> | undefined> {
  if (rows.length === 0) return undefined;
  const names = rows.map((row) => `interval:${alertSlug(row.id)}`);
  const states = await feeder.context.states.getBatch<unknown>(names, [vehicleId]);
  return states.get(vehicleId);
}

export type HeardHeld = { entry: VehicleMessages; slugs: Set<string>; index: number };

/**
 * Feeds one unit's heard thread from `messages`, each alert's messages cut into runs where its own
 * silence passed its threshold. Before storing anything new, it looks at the engine state's own
 * last active message and closes a stale episode at that message. A unit with one run per alert
 * group hands its entries to `hold` instead, so live units without a silence go together.
 */
export async function feedHeard(
  entry: VehicleMessages,
  messages: NormalizedMessage[],
  rows: HeardRow[],
  settings: TripSettings,
  feederOf: (slugs: Set<string>) => Feeder,
  hold?: (feed: HeardHeld) => void,
  heardStates?: Map<string, unknown>,
): Promise<Transition[]> {
  const gap = gapMs(settings);
  const allSlugs = new Set(rows.map((row) => alertSlug(row.id)));
  const annotated = (feederOf(allSlugs).driverFeeds?.length ?? 0) > 0;
  const groups = rows.some(scopedAlert)
    ? await scopedHeardGroups(messages, rows, gap, entry.vehicleId, annotated)
    : heardGroups(messages, rows, gap);
  const active = groups.filter((group) => group.messages.length > 0);
  const held =
    hold !== undefined &&
    active.every((group) => heardRuns(group.messages, group.threshold).length === 1);
  let initialStates = heardStates;
  if (initialStates === undefined && allSlugs.size > 0)
    initialStates = await readHeardStates(entry.vehicleId, rows, feederOf(allSlugs));
  const made: Transition[] = [];
  for (const [index, group] of groups.entries()) {
    if (group.messages.length === 0) continue;
    const slugs = new Set(group.rows.map((row) => alertSlug(row.id)));
    const feeder = feederOf(slugs);
    for (const [runIndex, run] of heardRuns(group.messages, group.threshold).entries()) {
      const first = run[0];
      if (!first) continue;
      const states =
        runIndex === 0 ? initialStates : await readHeardStates(entry.vehicleId, group.rows, feeder);
      const stale = staleHeardSlugs(group.rows, first.timestamp, gap, states);
      if (stale.size > 0) {
        const staleFeeder = feederOf(stale);
        await staleFeeder.dropPending(
          entry.vehicleId,
          new Set([...stale].map((slug) => `interval:${slug}`)),
        );
        if (first.ident)
          made.push(...(await closeAt(entry.vehicleId, first.ident, first.timestamp, staleFeeder)));
      }
      const next = { ...entry, messages: run };
      if (held) hold?.({ entry: next, slugs, index });
      else made.push(...(await throughEngine([next], feeder)));
    }
  }
  return made;
}
