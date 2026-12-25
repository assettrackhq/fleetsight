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

it('keeps the loader day for events, trips and every health row when splitting', () => {
  const at = (iso: string) => Date.parse(iso);
  const spans = (from: string, to: string) => [
    { id: 'd', name: 'Driver', from: at(from), to: at(to), groupIds: [] },
  ];
  const event = splitDriverIntervals(
    [
      {
        ...row,
        begin: at('2026-05-04T22:30:00Z'),
        end: at('2026-05-04T22:30:00Z'),
        day: '2026-05-05',
        events: 1,
        driverSpans: spans('2026-05-04T22:00:00Z', '2026-05-04T23:00:00Z'),
      },
    ],
    { ...spec([{ field: 'day' }]), source: 'events' } as never,
    [{ field: 'day' }] as never,
    FLEET_CATALOG,
  );
  expect(event.map((one) => [one.day, one.events])).toEqual([['2026-05-05', 1]]);
  const trip = splitDriverIntervals(
    [
      {
        ...row,
        begin: at('2026-05-09T23:00:00Z'),
        end: at('2026-05-10T01:00:00Z'),
        day: '2026-05-10',
        driverSpans: spans('2026-05-09T22:00:00Z', '2026-05-10T02:00:00Z'),
      },
    ],
    { ...spec([{ field: 'day' }]), source: 'trips' } as never,
    [{ field: 'day' }] as never,
    FLEET_CATALOG,
  );
  expect(trip.map((one) => [one.day, one.durationMin])).toEqual([['2026-05-10', 60 * 60_000]]);
  const day = 24 * 60 * 60_000;
  const first = at('2026-05-04T21:00:00Z');
  const health = splitDriverIntervals(
    ['2026-05-05', '2026-05-06', '2026-05-07'].map((label, index) => ({
      ...row,
      day: label,
      begin: first + index * day,
      end: first + (index + 1) * day,
      onlineHours: 1,
      windowHours: 24,
      driverSpans: spans('2026-05-04T20:00:00Z', '2026-05-08T00:00:00Z'),
    })),
    { ...spec([{ field: 'day' }, { field: 'driverId' }]), source: 'health' } as never,
    [{ field: 'day' }, { field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(health.map((one) => [one.day, one.driverId])).toEqual([
    ['2026-05-05', 'd'],
    ['2026-05-06', 'd'],
    ['2026-05-07', 'd'],
  ]);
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
