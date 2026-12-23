import { describe, expect, it } from 'vitest';
import { FLEET_CATALOG } from '../fleet/catalog.js';
import { createReports } from './index.js';

const names = ['a', 'b', 'c'];
const reports = createReports({
  catalog: FLEET_CATALOG,
  loaders: {
    trips: async () => names.map((unitId) => ({ unitId, distanceKm: 0.04 })),
    events: async () => [],
    media: async () => [],
    health: async () => [],
    units: async () => [],
    zoneVisits: async () => [],
    stops: async () => [],
  } as never,
  units: { list: async () => names.map((id) => ({ id, name: id, attrs: {} })) },
  groupLevels: 2,
  mostBuckets: 20000,
  mostDays: 7320,
});
const WINDOW = { from: '2026-03-01', to: '2026-03-02' };

describe('window bounds', () => {
  it('counts the implicit day grain and caps the window in days', () => {
    expect(
      reports.parseSpec({
        source: 'trips',
        window: { from: '0001-01-01', to: '9999-12-31' },
        groupBy: ['day'],
      }),
    ).toMatchObject({ error: expect.stringMatching(/^window: \d+ day buckets, at most 20000$/) });
    expect(
      reports.parseSpec({ source: 'health', window: { from: '0001-01-01', to: '9999-12-31' } }),
    ).toMatchObject({ error: expect.stringMatching(/^window: \d+ days, at most 7320$/) });
    expect(reports.parseSpec({ source: 'trips', window: WINDOW, groupBy: ['day'] })).toHaveProperty(
      'spec',
    );
  });
});

describe('refusal metadata', () => {
  it('keeps the compiler sentence and carries the path, what is accepted and the schema to read', () => {
    const refused = reports.parseSpec({
      source: 'events',
      window: WINDOW,
      metrics: [{ field: 'nope', agg: 'sum' }],
    });
    if (!('error' in refused)) throw new Error('expected a refusal');
    expect(refused.error).toBe('no such field: nope');
    expect(refused.path).toEqual(['metrics', 0, 'field']);
    expect(refused.accepted).toBe('a field of the `events` source');
    expect(refused.schema).toBe('report');
    expect(JSON.parse(JSON.stringify(refused))).toEqual({ error: 'no such field: nope' });
  });
});

describe('totals', () => {
  it('sums the unrounded values of every row, not the rows the limit kept', async () => {
    const parsed = reports.parseSpec({
      source: 'trips',
      window: WINDOW,
      groupBy: ['unit'],
      metrics: [{ field: 'distanceKm', agg: 'sum' }],
      limit: 2,
      totals: true,
    });
    if ('error' in parsed) throw new Error(parsed.error);
    const answer = await reports.runSpec(parsed.spec, 'UTC');
    expect(answer.rows).toHaveLength(2);
    expect(answer.rows[0]?.distanceKm).toBe(0);
    expect(answer.totals?.distanceKm).toBe(0.1);
  });
});

it('keeps the alignment a metric asks for', () => {
  const parsed = reports.parseSpec({
    source: 'trips',
    window: WINDOW,
    metrics: [{ field: 'distanceKm', agg: 'max', as: 'longest', align: 'right' }],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  expect(parsed.spec.metrics?.[0]).toMatchObject({ align: 'right' });
});

it('marks a grouped stamp as a time bucket even without any rows', async () => {
  const parsed = reports.parseSpec({
    source: 'events',
    window: WINDOW,
    columns: ['at'],
    groupBy: [{ field: 'at', granularity: 'hour' }],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  const answer = await reports.runSpec(parsed.spec, 'UTC');
  expect(answer.columns[0]).toMatchObject({ key: 'at', shape: 'stamp', timeBucket: true });
});
