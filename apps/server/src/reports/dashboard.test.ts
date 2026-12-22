// Pins what the page's parameters do to a card's question: a named span is counted from today and
// wins over the dates kept beside it, and the page's grouping moves only a chart split by time.
import { describe, expect, it } from 'vitest';
import { createDashboards, drawnOf, spanOf } from './dashboard.js';
import { createReports } from './engine/index.js';
import { FLEET_CATALOG } from './fleet/catalog.js';

const TODAY = '2026-12-06';

describe('spanOf', () => {
  it('counts a named span back from today, over the dates kept beside it', () => {
    const kept = { range: '7d' as const, from: '2026-01-01', to: '2026-01-07' };
    expect(spanOf(kept, {}, TODAY)).toEqual({ from: '2026-11-30', to: TODAY });
    expect(spanOf({ range: 'yesterday' }, {}, TODAY)).toEqual({
      from: '2026-12-05',
      to: '2026-12-05',
    });
  });

  it('lets the caller override either way, and keeps dates when nothing is named', () => {
    const kept = { range: '30d' as const };
    expect(spanOf(kept, { from: '2026-02-01', to: '2026-02-03' }, TODAY)).toEqual({
      from: '2026-02-01',
      to: '2026-02-03',
    });
    expect(spanOf({ from: '2026-01-01', to: '2026-01-02' }, { range: 'today' }, TODAY)).toEqual({
      from: TODAY,
      to: TODAY,
    });
    expect(spanOf({ from: '2026-01-01', to: '2026-01-02' }, {}, TODAY)).toEqual({
      from: '2026-01-01',
      to: '2026-01-02',
    });
  });
});

describe('drawnOf', () => {
  const bars = { data: 'report', show: 'bars', fields: [], only: {} };
  const ask = (groupBy?: unknown[]) => ({ source: 'events', ...(groupBy ? { groupBy } : {}) });

  it('keeps a chart split by type or unit on its split, whatever the page groups by', () => {
    for (const field of ['type', 'unit'])
      expect(drawnOf(bars, ask([{ field }]), 'week')).toMatchObject({ groupBy: [{ field }] });
  });

  it('leaves out a condition still being typed, down through all and any, and keeps the rest', () => {
    const typed = { field: 'type', op: '=', value: 'harsh_brake' };
    const blank = { field: 'severity', op: '=', value: '' };
    const filter = [blank, { any: [typed, blank] }, { all: [blank] }];
    expect(drawnOf({ ...bars, show: 'pie' }, { ...ask(), filter }, undefined)).toEqual({
      ...ask(),
      filter: [{ any: [typed] }],
    });
  });

  it('moves a chart split by time to the page grouping, and charts an unsplit one by day', () => {
    expect(drawnOf(bars, ask([{ field: 'day' }]), 'month')).toMatchObject({
      groupBy: [{ field: 'day', granularity: 'month' }],
    });
    expect(drawnOf({ ...bars, data: 'events', show: 'line' }, ask(), undefined)).toMatchObject({
      groupBy: [{ field: 'day' }],
    });
    /// A pie is never regrouped: its slices are whatever it is split by.
    expect(drawnOf({ ...bars, show: 'pie' }, ask([{ field: 'type' }]), 'week')).toEqual(
      ask([{ field: 'type' }]),
    );
  });
});

describe('runDefinition', () => {
  it('answers the cards whose source loads when another card fails', async () => {
    const unit = { id: 'a', name: 'Van A', attrs: {} };
    const reports = createReports({
      catalog: FLEET_CATALOG,
      loaders: {
        trips: async () => {
          throw new Error('relation "interval" does not exist');
        },
        events: async () => [],
        media: async () => [],
        health: async () => [],
        zoneVisits: async () => [],
        stops: async () => [],
        units: async (scope: { units: unknown[] }) => scope.units.map(() => ({ unitId: 'a' })),
      } as never,
      units: { list: async () => [unit] },
      groupLevels: 2,
      mostBuckets: 20000,
      mostDays: 7320,
    });
    const dashboards = createDashboards(reports, {
      widgets: 24,
      widgetRows: 100,
      longestName: 80,
      newId: () => 'id',
      today: () => '2026-03-02',
      unitsOf: async () => undefined,
      templateOf: async () => undefined,
    });
    const card = (key: string, source: string) => ({
      key,
      x: 0,
      y: 0,
      w: 4,
      h: 3,
      config: {
        data: 'report',
        show: 'table',
        fields: [],
        only: {},
        widget: {
          layout: { x: 0, y: 0, w: 4, h: 3 },
          query: { source, window: { from: '2026-03-01', to: '2026-03-02' } },
          view: { kind: 'table' },
        },
      },
    });
    const ran = await dashboards.runDefinition(
      {
        cards: [card('bad', 'trips'), card('good', 'units')] as never,
      },
      'UTC',
    );
    if ('error' in ran) throw new Error(ran.error);
    const [bad, good] = ran.widgets;
    expect(bad?.error).toBeTypeOf('string');
    expect(bad?.answer).toBeUndefined();
    expect(good?.error).toBeUndefined();
    expect(good?.answer?.rows).toHaveLength(1);
  });

  /// A card shows at most `widgetRows`, and says how many there were: a cut nobody is told about
  /// reads as the whole fleet.
  it('cuts a card to its rows and says how many the answer held', async () => {
    const fleet = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id, attrs: {} }));
    const reports = createReports({
      catalog: FLEET_CATALOG,
      loaders: {
        trips: async () => [],
        events: async () => [],
        media: async () => [],
        health: async () => [],
        zoneVisits: async () => [],
        stops: async () => [],
        units: async (scope: { units: { id: string }[] }) =>
          scope.units.map((unit) => ({ unitId: unit.id })),
      } as never,
      units: { list: async () => fleet },
      groupLevels: 2,
      mostBuckets: 20000,
      mostDays: 7320,
    });
    const run = async (widgetRows: number) => {
      const dashboards = createDashboards(reports, {
        widgets: 24,
        widgetRows,
        longestName: 80,
        newId: () => 'id',
        today: () => '2026-03-02',
        unitsOf: async () => undefined,
        templateOf: async () => undefined,
      });
      const widget = {
        layout: { x: 0, y: 0, w: 4, h: 3 },
        query: { source: 'units', window: { from: '2026-03-01', to: '2026-03-02' } },
        view: { kind: 'table' },
      };
      const config = { data: 'report', show: 'table', fields: [], only: {}, widget };
      const ran = await dashboards.runDefinition(
        {
          cards: [{ key: 'all', x: 0, y: 0, w: 4, h: 3, config }] as never,
        },
        'UTC',
      );
      if ('error' in ran) throw new Error(ran.error);
      return ran.widgets[0];
    };
    const cut = await run(3);
    expect(cut?.answer?.rows).toHaveLength(3);
    expect(cut?.rowsTotal).toBe(5);
    const whole = await run(5);
    expect(whole?.answer?.rows).toHaveLength(5);
    expect(whole).not.toHaveProperty('rowsTotal');
  });
});
