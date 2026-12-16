// How much a report's window holds before anything runs.
import { DAY_MS } from '@fleetsight-core/contract';
import type { dayOf } from '../day.js';
import type { Grouping, Source } from '../spec.js';
import type { Shapes } from './catalog.js';

type Day = NonNullable<ReturnType<typeof dayOf>>;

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
): { error: string } | undefined {
  const days = Math.ceil((to.at + DAY_MS - from.at) / DAY_MS);
  for (const one of groupBy) {
    const level = typeof one === 'string' ? { field: dimField(one) } : one;
    const time = level.field === 'day' || fieldOf(source, level.field)?.shape === 'stamp';
    if (!time) continue;
    /// A time level with no grain is filed by day.
    const grain = ('granularity' in level && level.granularity) || 'day';
    const buckets = Math.ceil(days * (BUCKETS_A_DAY[grain] ?? 1));
    if (buckets > mostBuckets) {
      return { error: `window: ${buckets} ${grain} buckets, at most ${mostBuckets}` };
    }
  }
  /// Whatever the grain, a loader may walk every day of the window.
  if (days > mostDays) return { error: `window: ${days} days, at most ${mostDays}` };
  return undefined;
}
