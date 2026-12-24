// How much a report's window holds before anything runs.

import { DAY_MS, dayOf, isZone } from '@routly/contract';
import { bad, type SpecBad } from '../refusal.js';
import type { Grouping, Source } from '../spec.js';
import type { Shapes } from './catalog.js';
import { asObject } from './pure.js';

type Day = NonNullable<ReturnType<typeof dayOf>>;

/// A spec's window: two real days and an optional zone they are read in, or the first thing wrong
/// with it.
export function windowIn(value: unknown): { from: Day; to: Day; tz?: string } | SpecBad {
  const window = asObject(value);
  const from = dayOf(window.from);
  const to = dayOf(window.to);
  if (!from || !to) {
    return bad(
      'window.from and window.to must be YYYY-MM-DD',
      ['window', !from ? 'from' : 'to'],
      'a day as YYYY-MM-DD',
    );
  }
  if (to.at + DAY_MS <= from.at)
    return bad('window.to is before window.from', ['window', 'to'], 'a day on or after from');
  const tz = window.tz;
  if (tz === undefined) return { from, to };
  if (typeof tz !== 'string' || !isZone(tz)) {
    return bad(
      `window.tz: no such time zone: ${String(tz)}`,
      ['window', 'tz'],
      'a time zone name such as UTC',
    );
  }
  return { from, to, tz };
}

/// How many buckets a day of window makes at each grain, for counting them before anything runs.
/// `weekday` folds every day into seven, so a window's length does not grow it.
const BUCKETS_A_DAY: Partial<Record<string, number>> = {
  hour: 24,
  day: 1,
  week: 1 / 7,
  month: 1 / 30,
  weekday: 0,
};

/// A dense report fills in every bucket its window has, so the window and the grain together say
/// how much the engine will hold: a thousand years by the hour is nine million labels in one
/// process. The window stays open and the buckets are the bound.
export function tooManyBuckets(
  { dimField, fieldOf, mostBuckets, mostDays }: Shapes,
  from: Day,
  to: Day,
  groupBy: Grouping[],
  source: Source,
): SpecBad | undefined {
  const days = Math.ceil((to.at + DAY_MS - from.at) / DAY_MS);
  for (const one of groupBy) {
    const level = typeof one === 'string' ? { field: dimField(one) } : one;
    const time = level.field === 'day' || fieldOf(source, level.field)?.shape === 'stamp';
    if (!time) continue;
    /// A time level with no grain is filed by day.
    const grain = ('granularity' in level && level.granularity) || 'day';
    const buckets = Math.ceil(days * (BUCKETS_A_DAY[grain] ?? 1));
    if (buckets > mostBuckets) {
      return bad(
        `window: ${buckets} ${grain} buckets, at most ${mostBuckets}`,
        ['window'],
        `at most ${mostBuckets} ${grain} buckets`,
      );
    }
  }
  /// Whatever the grain, a loader may walk every day of the window.
  if (days > mostDays)
    return bad(`window: ${days} days, at most ${mostDays}`, ['window'], `at most ${mostDays} days`);
  return undefined;
}
