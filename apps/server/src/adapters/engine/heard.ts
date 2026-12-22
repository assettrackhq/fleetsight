// The heard thread's runs and groups: a silence is the unit's, measured over every heard message,
// and a message missing an alert's sensor changes nothing in that alert.
import type { NormalizedMessage } from 'fleet-telematics-engine';
import type { AlertRow } from '../../db/schema.js';
import { alertSlug, sensorKey } from './alerts.js';
import { closeBefore, type Feeder, type Fix, runsOf, throughEngine } from './feed.js';
import type { Transition, VehicleMessages } from './message.js';
import { gapMs, stillMs, type TripSettings } from './tripSettings.js';

export type HeardRow = Pick<AlertRow, 'id' | 'trigger'>;

/**
 * The messages each heard alert of a unit hears: a message without a place is left out of an alert
 * whose sensor reads null on it, so a missing reading does not end its episode. Alerts that hear
 * the same messages share a group.
 */
function heardGroups(
  messages: NormalizedMessage[],
  rows: HeardRow[],
): { rows: HeardRow[]; messages: NormalizedMessage[] }[] {
  const groups = new Map<string, { rows: HeardRow[]; keep: boolean[] }>();
  for (const row of rows) {
    const keep = messages.map(
      (m) =>
        (m.lat !== null && m.lon !== null) ||
        row.trigger.kind !== 'sensor' ||
        m.rawData?.[sensorKey(row.trigger.sensor)] != null,
    );
    const key = keep.map((yes) => (yes ? '1' : '0')).join('');
    const found = groups.get(key);
    if (found) found.rows.push(row);
    else groups.set(key, { rows: [row], keep });
  }
  return [...groups.values()].map(({ rows, keep }) => ({
    rows,
    messages: messages.filter((_, i) => keep[i]),
  }));
}

export type HeardHeld = { entry: VehicleMessages; slugs: Set<string>; index: number };

/**
 * Feeds one unit's heard thread from `messages`, cut into the unit's runs from `prior` first.
 * Every heard alert closes at each cut, even when the next run carries none of its messages, then
 * each run's messages are filtered and fed per alert group without cutting them again. A unit with
 * one run hands its groups to `hold` instead, so live units without a silence go together.
 */
export async function feedHeard(
  entry: VehicleMessages,
  messages: NormalizedMessage[],
  rows: HeardRow[],
  prior: Fix | undefined,
  settings: TripSettings,
  feederOf: (slugs: Set<string>) => Feeder,
  hold?: (feed: HeardHeld) => void,
): Promise<Transition[]> {
  const runs = runsOf(messages, prior, gapMs(settings));
  const held = runs.length === 1 && hold !== undefined;
  const allSlugs = new Set(rows.map((row) => alertSlug(row.id)));
  const made: Transition[] = [];
  let last = prior?.at;
  for (const [i, run] of runs.entries()) {
    const first = run[0];
    if (!first) continue;
    if (i > 0 && last && first.ident)
      made.push(
        ...(await closeBefore(
          entry.vehicleId,
          first.ident,
          first.timestamp,
          last,
          stillMs(settings),
          feederOf(allSlugs),
        )),
      );
    for (const [index, group] of heardGroups(run, rows).entries()) {
      if (group.messages.length === 0) continue;
      const slugs = new Set(group.rows.map((row) => alertSlug(row.id)));
      const next = { ...entry, messages: group.messages };
      if (held) hold({ entry: next, slugs, index });
      else made.push(...(await throughEngine([next], feederOf(slugs))));
    }
    last = run.at(-1)?.timestamp;
  }
  return made;
}
