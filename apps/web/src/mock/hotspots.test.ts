import { describe, expect, it } from 'vitest';
import { answer } from './dashboards/answer';
import { DAY, events, ymd } from './fixtures';
import { hotspotsOf } from './hotspots';
import { matchEvents } from './query';

describe('a demo report by place', () => {
  const report = (window: { from: string; to: string }, type?: string) =>
    answer({
      source: 'events',
      window,
      groupBy: [{ field: 'place' }],
      metrics: [{ field: 'events', agg: 'sum' }],
      columns: ['place', 'events'],
      sort: [{ by: 'events', dir: 'desc' }],
      ...(type ? { filter: [{ field: 'type', op: '=', value: type }] } : {}),
    }).rows;
  const map = (window: { from: string; to: string }, type?: string) =>
    hotspotsOf(
      matchEvents(new URLSearchParams({ ...window, ...(type ? { type } : {}) })),
    ).hotspots.map(({ name, events }) => ({ place: name, events }));
  const month = { from: ymd(30 * DAY), to: ymd(0) };

  it('names, counts and ranks places as the demo map does', () => {
    expect(report(month).length).toBeGreaterThan(1);
    expect(report(month)).toEqual(map(month));
  });

  it('is narrowed by the type and the days asked about', () => {
    const type = events[0]?.event.type;
    expect(report(month, type)).toEqual(map(month, type));
    expect(report(month, type)).not.toEqual(report(month));
    expect(report({ from: '2020-01-01', to: '2020-01-31' })).toEqual([]);
  });
});
