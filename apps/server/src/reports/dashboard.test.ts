// Pins what the page's parameters do to a card's question: a named span is counted from today and
// wins over the dates kept beside it, and the page's grouping moves only a chart split by time.
import { describe, expect, it } from 'vitest';
import { drawnOf, spanOf } from './dashboard.js';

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
