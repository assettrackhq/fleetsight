import { expect, it } from 'vitest';
import { FLEET_CATALOG } from '../fleet/catalog.js';
import { splitDriverIntervals } from './drivers.js';
import { createReports } from './index.js';
import type { Raw } from './types.js';

const row: Raw = {
  begin: Date.parse('2026-01-01T10:00:00Z'),
  end: Date.parse('2026-01-01T11:00:00Z'),
  unitId: 'u',
  durationMin: 60 * 60_000,
  events: 1,
  driverSpans: [
    {
      id: 'd',
      name: 'Driver',
      from: Date.parse('2026-01-01T10:00:00Z'),
      to: Date.parse('2026-01-01T11:00:00Z'),
      groupIds: ['g1', 'g2'],
    },
  ],
};
const spec = (groupBy = [{ field: 'driverGroupId' }]) => ({
  source: 'trips',
  window: { from: '2026-01-01', to: '2026-01-02' },
  columns: ['driverGroupId', 'durationMin'],
  groupBy,
});

it('splits assignment durations once and leaves event points whole', () => {
  const two = [
    {
      ...row,
      driverSpans: [
        {
          id: 'one',
          name: 'One',
          from: Date.parse('2026-01-01T10:00:00Z'),
          to: Date.parse('2026-01-01T10:30:00Z'),
          groupIds: ['g1'],
        },
        {
          id: 'two',
          name: 'Two',
          from: Date.parse('2026-01-01T10:30:00Z'),
          to: Date.parse('2026-01-01T11:00:00Z'),
          groupIds: ['g1'],
        },
      ],
    },
  ];
  const driver = splitDriverIntervals(
    two,
    spec([{ field: 'driverId' }]) as never,
    [{ field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(driver.map((one) => [one.driverName, one.durationMin])).toEqual([
    ['One', 30 * 60_000],
    ['Two', 30 * 60_000],
  ]);
  const point = splitDriverIntervals(
    [{ ...row, begin: 60_000, end: 60_000, kind: 'point' }],
    { ...spec([{ field: 'driverId' }]), source: 'events' } as never,
    [{ field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(point[0]?.events).toBe(1);

  const handover = Date.parse('2026-01-01T10:30:00Z');
  const atHandover = splitDriverIntervals(
    [
      {
        ...row,
        source: 'events',
        begin: handover,
        end: handover,
        events: 1,
        driverSpans: [
          { id: 'one', name: 'One', from: row.begin, to: handover, groupIds: ['g1'] },
          { id: 'two', name: 'Two', from: handover, to: row.end, groupIds: ['g1'] },
        ],
      },
    ],
    { ...spec([{ field: 'driverId' }]), source: 'events' } as never,
    [{ field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(atHandover).toHaveLength(1);
  expect(atHandover[0]?.driverId).toBe('two');
  expect(atHandover[0]?.events).toBe(1);
});

it('overlapping group rows never add up twice in the totals', async () => {
  const reports = createReports({
    catalog: FLEET_CATALOG,
    loaders: Object.fromEntries(
      Object.keys(FLEET_CATALOG.sources).map((source) => [source, async () => [row]]),
    ) as never,
    driverRows: async (rows) => rows,
    units: { list: async () => [{ id: 'u', name: 'Unit', attrs: {} }] },
    groupLevels: 2,
    mostBuckets: 100,
    mostDays: 100,
  });
  const parsed = reports.parseSpec({
    source: 'trips',
    window: { from: '2026-01-01', to: '2026-01-02' },
    groupBy: ['driverGroup'],
    metrics: [{ field: 'durationMin', agg: 'sum' }],
    totals: true,
  });
  if ('error' in parsed) throw new Error(parsed.error);
  const answer = await reports.runSpec(parsed.spec, 'UTC');
  expect(answer.rows).toEqual([
    { driverGroupId: 'g1', durationMin: 60 },
    { driverGroupId: 'g2', durationMin: 60 },
  ]);
  expect(answer.totals?.durationMin).toBe(60);
});
