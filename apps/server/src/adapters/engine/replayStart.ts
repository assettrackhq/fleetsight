// Where a recompute starts: the earliest moment the engine still holds something open for the unit
// and the kept fixes it reaches back over, so one chunk equals a recompute over the whole history.
import { and, eq, gte, lt, min, ne } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { calcState, interval } from '../../db/schema.js';
import { engineContext } from './context.js';
import { MONITOR_TYPE, type Partitioned, statesOf } from './feed.js';
import { storedFixes } from './jobContext.js';
import { gapMs, stillMs, type TripSettings } from './tripSettings.js';

/// The earliest moment something the engine wrote or holds for the unit is still open at `at`, or
/// closed shortly before it that a fix at `at` would have kept going: a trip a silence closed while
/// the batches inside it were still on their way rejoins them.
async function reachBack(vehicleId: string, at: Date, still: number): Promise<Date> {
  let from = at;
  for (;;) {
    const spans = (
      await db
        .select({ begin: min(interval.begin) })
        .from(interval)
        .where(
          and(
            eq(interval.vehicleId, vehicleId),
            ne(interval.type, MONITOR_TYPE),
            lt(interval.begin, from),
            gte(interval.end, new Date(from.getTime() - still)),
          ),
        )
    )[0]?.begin;
    let earliest = spans ? spans.getTime() : from.getTime();
    for (const row of await db
      .select(columns(calcState))
      .from(calcState)
      .where(statesOf(vehicleId))) {
      for (const part of Object.values(row.state as Partitioned)) {
        const began = part.openedAt ?? part.pendingSince;
        if (began) earliest = Math.min(earliest, Date.parse(began));
      }
    }
    if (earliest >= from.getTime()) return from;
    from = new Date(earliest);
  }
}

/// The longest any calculator of the unit keeps an episode alive across a break, in ms: the trip's
/// still time or an alert's ignore-under window, the latter read off the unit's resolved profile.
async function horizonMs(vehicleId: string, settings: TripSettings): Promise<number> {
  const profile = (await engineContext.profiles('calculators', [vehicleId])).get(vehicleId);
  if (!profile) return stillMs(settings);
  let most = 0;
  for (const calculator of Object.values(profile.config))
    most = Math.max(most, calculator.behavior?.maxInactiveS ?? 0);
  return most * SECOND_MS;
}

/// The earliest fix of the kept chain reaching `at`: walks back page by page while each gap to the
/// next fix is shorter than a silence or within the horizon, stopping at a gap boundary or `floor`.
async function chainStart(
  ident: string,
  at: Date,
  floor: Date,
  gap: number,
  horizon: number,
): Promise<Date> {
  let start = at;
  let newer = at.getTime();
  let cursor = at;
  for (;;) {
    const page = await storedFixes.before(ident, cursor, limits.units.replayChunk);
    if (page.length === 0) return start;
    for (const row of page) {
      const when = Date.parse(row.timestamp);
      const spacing = newer - when;
      if (spacing >= gap && spacing > horizon) return start;
      if (when <= floor.getTime()) return floor;
      start = new Date(when);
      newer = when;
    }
    if (page.length < limits.units.replayChunk) return start;
    cursor = new Date(Date.parse(page.at(-1)?.timestamp ?? ''));
  }
}

/// Where a recompute starts to equal one over the whole history: the kept-fix chain and what the
/// engine still holds or closed within its horizon, iterated until neither reaches earlier.
export async function replayStartOf(
  vehicleId: string,
  ident: string,
  from: Date,
  floor: Date,
  settings: TripSettings,
): Promise<Date> {
  const horizon = await horizonMs(vehicleId, settings);
  const gap = gapMs(settings);
  let start = from;
  for (;;) {
    const back = await reachBack(vehicleId, start, horizon);
    const chained = await chainStart(ident, back, floor, gap, horizon);
    const next = new Date(Math.max(Math.min(back.getTime(), chained.getTime()), floor.getTime()));
    if (next.getTime() >= start.getTime()) return start;
    start = next;
  }
}
