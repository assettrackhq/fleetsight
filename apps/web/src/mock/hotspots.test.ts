import { describe, expect, it } from 'vitest';
import type { EventRow, ReportSpec } from '@/api';
import { answer } from './dashboards/answer';
import { DAY, events, ymd } from './fixtures';
import { hotspotsOf, placesOf } from './hotspots';
import { matchEvents } from './query';

describe('a demo report by place', () => {
  const report = (window: { from: string; to: string }, filter: unknown[] = []) =>
    answer({
      source: 'events',
      window,
      groupBy: [{ field: 'place' }],
      metrics: [{ field: 'events', agg: 'sum' }],
      columns: ['place', 'events'],
      sort: [{ by: 'events', dir: 'desc' }],
      // A widget's filter may be a tree, which the contract's flat list does not describe.
      filter: filter as ReportSpec['filter'],
    }).rows;
  const month = { from: ymd(30 * DAY), to: ymd(0) };
  const rows = matchEvents(new URLSearchParams(month));
  const counted = (some: EventRow[]) =>
    placesOf(some).map(({ name, events }) => ({ place: name, events }));

  it('names, counts and ranks places as the demo map does, past the ten the map shows', () => {
    expect(report(month)).toEqual(counted(rows));
    const { hotspots } = hotspotsOf(rows);
    expect(hotspots).toHaveLength(10);
    expect(report(month).length).toBeGreaterThan(10);
    expect(report(month).slice(0, 10)).toEqual(
      hotspots.map(({ name, events }) => ({ place: name, events })),
    );
  });

  it('is narrowed by the days asked about', () => {
    expect(report({ from: '2020-01-01', to: '2020-01-31' })).toEqual([]);
  });

  const [first = '', second = ''] = new Set(events.map(({ event }) => event.type));
  const type = (op: string, value: unknown) => ({ field: 'type', op, value });
  const placed = { field: 'place', op: '!=', value: 'No position' };
  it.each<[string, unknown[], (type: string) => boolean]>([
    ['=', [type('=', first)], (one) => one === first],
    ['!=', [type('!=', first)], (one) => one !== first],
    ['in', [type('in', [first, second])], (one) => one === first || one === second],
    ['contains', [type('contains', first.toUpperCase())], (one) => one.includes(first)],
    [
      'two conditions',
      [placed, type('!=', first), type('!=', second)],
      (one) => one !== first && one !== second,
    ],
    [
      'any',
      [{ any: [type('=', first), type('=', second)] }],
      (one) => one === first || one === second,
    ],
    [
      'all',
      [{ all: [type('!=', first), { any: [type('=', first), type('=', second)] }] }],
      (one) => one === second,
    ],
  ])('is narrowed by the type: %s', (_, filter, kept) => {
    const some = rows.filter(({ event }) => kept(event.type));
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(rows.length);
    expect(report(month, filter)).toEqual(counted(some));
  });
});
