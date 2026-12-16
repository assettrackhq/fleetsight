import type { ActivityDay } from 'dddparser';
import { expect, it } from 'vitest';
import { mergeDays } from './compliance.js';

const day = (date: string, tag: number) => ({ date, tag }) as unknown as ActivityDay;

it('keeps one day per date, the newer download winning, sorted', () => {
  const merged = mergeDays([
    { at: 2, days: [day('2020-01-03', 2), day('2020-01-02', 2)] },
    { at: 1, days: [day('2020-01-01', 1), day('2020-01-02', 1)] },
    { at: 3, days: [day('2020-01-03', 3)] },
  ]);
  expect(merged.map((d) => [d.date, (d as unknown as { tag: number }).tag])).toEqual([
    ['2020-01-01', 1],
    ['2020-01-02', 2],
    ['2020-01-03', 3],
  ]);
});
