import { expect, it } from 'vitest';
import { FLEET_CATALOG } from '../fleet/catalog.js';
import { splitDriverIntervals } from './drivers.js';
import { createReports, DRIVER_SELECTION } from './index.js';
import { aggregate } from './pure.js';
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

it('assigns each trip event to the driver on duty when it happened', () => {
  const split = splitDriverIntervals(
    [
      {
        ...row,
        eventTimes: [Date.parse('2026-01-01T10:05:00Z')],
        driverSpans: [
          {
            id: 'one',
            name: 'One',
            from: row.begin,
            to: Date.parse('2026-01-01T10:15:00Z'),
            groupIds: ['g1'],
          },
          {
            id: 'two',
            name: 'Two',
            from: Date.parse('2026-01-01T10:15:00Z'),
            to: row.end,
            groupIds: ['g1'],
          },
        ],
      },
    ],
    spec([{ field: 'driverId' }]) as never,
    [{ field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(split.map((one) => [one.driverName, one.events])).toEqual([
    ['One', 1],
    ['Two', 0],
  ]);
});

it('attributes health evidence by its instant, not the driver time shares', () => {
  const from = Date.parse('2026-01-01T00:00:00Z');
  const handover = Date.parse('2026-01-01T12:00:00Z');
  const to = Date.parse('2026-01-02T00:00:00Z');
  const at = (hour: number) => from + hour * 60 * 60_000;
  const health: Raw = {
    unitId: 'u',
    begin: from,
    end: to,
    events: 4,
    clips: 3,
    dataBytes: 700,
    onlineHours: 3,
    eventEvidence: [1, 2, 3, 4].map((hour) => ({ at: at(hour), value: 1 })),
    clipEvidence: [1, 2, 13].map((hour) => ({ at: at(hour), value: 1 })),
    byteEvidence: [
      { at: at(1), value: 100 },
      { at: at(2), value: 200 },
      { at: at(13), value: 400 },
    ],
    onlineEvidence: [
      { at: at(1), value: 1, key: 1 },
      { at: at(1.25), value: 1, key: 1 },
      { at: at(2), value: 1, key: 2 },
      { at: at(13), value: 1, key: 13 },
    ],
    driverSpans: [
      { id: 'one', name: 'One', from, to: handover, groupIds: [] },
      { id: 'two', name: 'Two', from: handover, to, groupIds: [] },
    ],
  };
  const split = splitDriverIntervals(
    [health],
    { ...spec([{ field: 'driverId' }]), source: 'health' } as never,
    [{ field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(
    split.map((one) => [one.driverName, one.events, one.clips, one.dataBytes, one.onlineHours]),
  ).toEqual([
    ['One', 4, 2, 300, 2],
    ['Two', 0, 1, 400, 1],
  ]);

  const reports = createReports({
    catalog: FLEET_CATALOG,
    loaders: Object.fromEntries(
      Object.keys(FLEET_CATALOG.sources).map((source) => [source, async () => [health]]),
    ) as never,
    driverRows: async (rows) => rows,
    units: { list: async () => [{ id: 'u', name: 'Unit', attrs: {} }] },
    groupLevels: 2,
    mostBuckets: 100,
    mostDays: 100,
  });
  const parsed = reports.parseSpec({
    source: 'health',
    window: { from: '2026-01-01', to: '2026-01-02' },
    groupBy: ['unit'],
    metrics: [
      {
        field: 'events',
        agg: 'sum',
        as: 'oneEvents',
        where: [{ field: 'driverId', op: '=', value: 'one' }],
      },
      {
        field: 'events',
        agg: 'sum',
        as: 'twoEvents',
        where: [{ field: 'driverId', op: '=', value: 'two' }],
      },
    ],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  return expect(reports.runSpec(parsed.spec, 'UTC')).resolves.toMatchObject({
    rows: [{ unit: 'Unit', oneEvents: 4, twoEvents: 0 }],
  });
});

it('keeps a range occurrence whole for the driver on duty at its start', () => {
  const split = splitDriverIntervals(
    [
      {
        begin: row.begin,
        end: row.end,
        unitId: 'u',
        zone: 'Depot',
        dwellMin: 60 * 60_000,
        visits: 1,
        driverSpans: [
          {
            id: 'one',
            name: 'One',
            from: row.begin,
            to: Date.parse('2026-01-01T10:15:00Z'),
            groupIds: ['g1'],
          },
          {
            id: 'two',
            name: 'Two',
            from: Date.parse('2026-01-01T10:15:00Z'),
            to: row.end,
            groupIds: ['g1'],
          },
        ],
      },
    ],
    { ...spec([{ field: 'driverId' }]), source: 'zoneVisits' } as never,
    [{ field: 'driverId' }] as never,
    FLEET_CATALOG,
  );
  expect(split.map((one) => [one.driverName, one.visits, one.dwellMin])).toEqual([
    ['One', 1, 15 * 60_000],
    ['Two', 0, 45 * 60_000],
  ]);
});

it('attributes driver fields without an explicit driver selection', async () => {
  const event = (at: string, driverSpans: Raw['driverSpans']): Raw => ({
    unitId: 'u',
    at: Date.parse(at),
    events: 1,
    driverSpans,
  });
  const span = (id: string, name: string, from: string, to: string) => ({
    id,
    name,
    from: Date.parse(from),
    to: Date.parse(to),
    groupIds: [],
  });
  const loaded = [
    event('2026-01-01T10:00:00Z', [
      span('one', 'One', '2026-01-01T09:00:00Z', '2026-01-01T10:05:00Z'),
    ]),
    event('2026-01-01T10:10:00Z', [
      span('two', 'Two', '2026-01-01T10:05:00Z', '2026-01-01T10:15:00Z'),
    ]),
    event('2026-01-01T10:20:00Z', []),
  ];
  const reports = createReports({
    catalog: FLEET_CATALOG,
    loaders: Object.fromEntries(
      Object.keys(FLEET_CATALOG.sources).map((source) => [
        source,
        async () => loaded.map(({ at, events, unitId }) => ({ at, events, unitId })),
      ]),
    ) as never,
    driverRows: async (rows) =>
      rows.map((one) => ({
        ...one,
        begin: one.at,
        end: one.at,
        driverSpans: loaded.find((event) => event.at === one.at)?.driverSpans,
      })),
    units: { list: async () => [{ id: 'u', name: 'Unit', attrs: {} }] },
    groupLevels: 2,
    mostBuckets: 100,
    mostDays: 100,
  });
  const window = { from: '2026-01-01', to: '2026-01-02' };
  const run = async (question: Record<string, unknown>) => {
    const parsed = reports.parseSpec({ source: 'events', window, ...question });
    if ('error' in parsed) throw new Error(parsed.error);
    return (await reports.runSpec(parsed.spec, 'UTC')).rows;
  };

  await expect(
    run({
      groupBy: [{ field: 'driverName' }],
      columns: ['driverName', 'events'],
      metrics: [{ field: 'events', agg: 'sum' }],
      sort: [{ by: 'driverName' }],
    }),
  ).resolves.toEqual([
    { events: 1 },
    { driverName: 'One', events: 1 },
    { driverName: 'Two', events: 1 },
  ]);
  expect((await run({ columns: ['driverName'] })).map((one) => one.driverName)).toEqual([
    'One',
    'Two',
    undefined,
  ]);
  await expect(
    run({
      groupBy: ['unit'],
      metrics: [
        {
          field: 'events',
          agg: 'sum',
          as: 'oneEvents',
          where: [{ field: 'driverName', op: '=', value: 'One' }],
        },
      ],
    }),
  ).resolves.toEqual([{ unit: 'Unit', oneEvents: 1 }]);
});
it('counts a handover trip once in a unit aggregate that selects both drivers', async () => {
  const handover: Raw = {
    ...row,
    kind: 'trip',
    began: row.begin,
    ended: row.end,
    eventTimes: [Date.parse('2026-01-01T10:05:00Z')],
    driverSpans: [
      {
        id: 'one',
        name: 'One',
        from: row.begin,
        to: Date.parse('2026-01-01T10:15:00Z'),
        groupIds: ['g1'],
      },
      {
        id: 'two',
        name: 'Two',
        from: Date.parse('2026-01-01T10:15:00Z'),
        to: row.end,
        groupIds: ['g1'],
      },
    ],
  };
  const reports = createReports({
    catalog: FLEET_CATALOG,
    loaders: Object.fromEntries(
      Object.keys(FLEET_CATALOG.sources).map((source) => [source, async () => [handover]]),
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
    groupBy: ['unit'],
    metrics: [
      { field: 'began', agg: 'count', as: 'trips' },
      { field: 'durationMin', agg: 'sum', as: 'drivingMin' },
      { field: 'events', agg: 'sum' },
    ],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  parsed.spec[DRIVER_SELECTION] = new Map([
    ['one', new Set(['*'])],
    ['two', new Set(['*'])],
  ]);
  const answer = await reports.runSpec(parsed.spec, 'UTC');
  expect(answer.rows).toEqual([{ unit: 'Unit', trips: 1, drivingMin: 60, events: 1 }]);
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

const handoverCase = (startField: string, endField: string) => {
  const from = Date.parse('2026-05-05T10:00:00Z');
  const to = Date.parse('2026-05-05T11:05:00Z');
  const handover = Date.parse('2026-05-05T10:55:00Z');
  const spans = [
    { id: 'one', name: 'One', from, to: handover, groupIds: [] },
    { id: 'two', name: 'Two', from: handover, to, groupIds: [] },
  ];
  return {
    from,
    to,
    handover,
    spans,
    row: {
      begin: from,
      end: to,
      unitId: 'u',
      [startField]: from,
      [endField]: to,
      driverSpans: spans,
    } as Raw,
  };
};

const hourly = (field: string) => ({ field, granularity: 'hour' as const });

it('uses a whole handed-over trip for average and minimum, not its temporal shares', () => {
  const test = handoverCase('began', 'ended');
  const minute = 60_000;
  const trip = {
    ...test.row,
    distanceKm: 130,
    durationMin: 65 * minute,
    maxSpeedKmh: 80,
  };
  const split = (input: Raw) =>
    splitDriverIntervals([input], spec([{ field: 'unitId' }]) as never, [], FLEET_CATALOG);
  const parts = split(trip);
  expect(parts.map((one) => one.durationMin)).toEqual([55 * minute, 10 * minute]);
  expect(aggregate(parts, { field: 'began', agg: 'count' })).toBe(1);
  expect(aggregate(parts, { field: 'durationMin', agg: 'sum' })).toBe(65 * minute);
  expect(aggregate(parts, { field: 'durationMin', agg: 'min' })).toBe(65 * minute);
  expect(aggregate(parts, { field: 'durationMin', agg: 'avg' })).toBe(65 * minute);
  expect(aggregate(parts, { field: 'distanceKm', agg: 'sum' })).toBe(130);
  expect(aggregate(parts, { field: 'distanceKm', agg: 'min' })).toBe(130);
  expect(aggregate(parts, { field: 'distanceKm', agg: 'avg' })).toBe(130);
  /// Maximum and non-additive measures retain their existing allocation semantics.
  expect(aggregate(parts, { field: 'durationMin', agg: 'max' })).toBe(55 * minute);
  expect(aggregate(parts, { field: 'maxSpeedKmh', agg: 'avg' })).toBe(80);

  const first = test.spans[0]!;
  const second = test.spans[1]!;
  const middle = Date.parse('2026-05-05T11:00:00Z');
  const rejoined = split({
    ...trip,
    driverSpans: [first, { ...second, to: middle }, { ...first, from: middle, to: test.to }],
  });
  expect(rejoined).toHaveLength(3);
  expect(rejoined.map((one) => one.driverId)).toEqual([first.id, second.id, first.id]);
  expect(aggregate(rejoined, { field: 'durationMin', agg: 'avg' })).toBe(65 * minute);
  expect(aggregate(rejoined, { field: 'durationMin', agg: 'min' })).toBe(65 * minute);
});

it('retains instant-event and whole-visit allocations for minimum and average', () => {
  const test = handoverCase('began', 'ended');
  const eventTimes = [test.from + 10 * 60_000, test.from + 20 * 60_000];
  const trips = splitDriverIntervals(
    [{ ...test.row, events: 2, eventTimes }],
    spec([{ field: 'unitId' }]),
    [],
    FLEET_CATALOG,
  );
  expect(trips.map((one) => one.events)).toEqual([2, 0]);
  const visit = handoverCase('entered', 'left');
  const visits = splitDriverIntervals(
    [{ ...visit.row, visits: 2 }],
    { ...spec([{ field: 'unitId' }]), source: 'zoneVisits' },
    [],
    FLEET_CATALOG,
  );
  expect(visits.map((one) => one.visits)).toEqual([2, 0]);
  for (const [parts, field] of [
    [trips, 'events'],
    [visits, 'visits'],
  ] as const) {
    expect(aggregate(parts.slice(1), { field, agg: 'avg' })).toBe(0);
    expect(aggregate(parts.slice(1), { field, agg: 'min' })).toBe(0);
  }
});

const STAMPED_SOURCES = [
  { source: 'trips', start: 'began', end: 'ended' },
  { source: 'zoneVisits', start: 'entered', end: 'left' },
  { source: 'stops', start: 'began', end: 'ended' },
];

it.each(STAMPED_SOURCES)(
  'groups $source by report-clipped rather than public occurrence bounds',
  ({ source, start, end }) => {
    const midnight = Date.parse('2026-05-05T00:00:00Z');
    const clipped = {
      ...handoverCase(start, end).row,
      begin: midnight,
      end: Date.parse('2026-05-05T01:00:00Z'),
      [start]: Date.parse('2026-05-04T23:00:00Z'),
      [end]: Date.parse('2026-05-05T01:00:00Z'),
    } as Raw;
    const parts = (field: string) =>
      splitDriverIntervals(
        [clipped],
        { ...spec([{ field, granularity: 'hour' }] as never), source } as never,
        [{ field, granularity: 'hour' }] as never,
        FLEET_CATALOG,
      );
    expect(parts(start).map((one) => one[start])).toEqual([midnight]);
    expect(parts(end).map((one) => one[end])).toEqual([clipped.end]);
    const rightClipped = {
      ...clipped,
      begin: Date.parse('2026-05-04T23:00:00Z'),
      end: midnight,
    };
    expect(
      splitDriverIntervals(
        [rightClipped],
        { ...spec([{ field: end, granularity: 'hour' }] as never), source } as never,
        [{ field: end, granularity: 'hour' }] as never,
        FLEET_CATALOG,
      ).map((one) => one[end]),
    ).toEqual([midnight]);
  },
);

it('preserves an unrelated public stamp inside the clipped period', () => {
  const lastSeen = Date.parse('2026-05-05T10:30:00Z');
  const parts = handoverCase('began', 'ended');
  const health = {
    ...FLEET_CATALOG,
    sources: {
      ...FLEET_CATALOG.sources,
      health: {
        ...FLEET_CATALOG.sources.health!,
        fields: {
          ...FLEET_CATALOG.sources.health!.fields,
          lastSeen: { key: 'lastSeen', label: 'Seen', kind: 'dimension', shape: 'stamp' },
        },
      },
    },
  } as typeof FLEET_CATALOG;
  const seen = splitDriverIntervals(
    [
      {
        begin: Date.parse('2026-05-05T00:00:00Z'),
        end: Date.parse('2026-05-06T00:00:00Z'),
        lastSeen,
        driverSpans: parts.spans,
      },
    ],
    { ...spec([hourly('lastSeen')]), source: 'health' } as never,
    [hourly('lastSeen')],
    health,
  );
  expect(seen.map((one) => one.lastSeen)).toEqual([lastSeen, lastSeen, lastSeen, lastSeen]);
});

it('preserves null and missing occurrence ends when timestamp grouping splits', () => {
  const parts = handoverCase('began', 'ended');
  const grouped = (ended: number | null | undefined) => {
    const input = { ...parts.row, ended };
    if (ended === undefined) delete input.ended;
    return splitDriverIntervals(
      [input],
      { ...spec([hourly('ended')]), source: 'stops' } as never,
      [hourly('ended')],
      FLEET_CATALOG,
    );
  };
  expect(grouped(null).map((one) => one.ended)).toEqual([null, null]);
  const missing = grouped(undefined);
  expect(missing.map((one) => one.ended)).toEqual([undefined, undefined]);
  expect(missing.every((one) => !Object.hasOwn(one, 'ended'))).toBe(true);
});

it.each(STAMPED_SOURCES)(
  'clips every $source time level, including after day and another stamp',
  ({ source, start, end }) => {
    const test = handoverCase(start, end);
    const split = (levels: { field: string; granularity?: 'hour' }[]) =>
      splitDriverIntervals(
        [{ ...test.row, day: '2026-05-05' }],
        { ...spec(levels as never), source } as never,
        levels as never,
        FLEET_CATALOG,
      );
    expect(
      split([{ field: 'day' }, { field: start, granularity: 'hour' }]).map((one) => [
        one.day,
        one[start],
      ]),
    ).toEqual([
      ['2026-05-05', test.from],
      ['2026-05-05', test.handover],
    ]);
    expect(
      split([
        { field: start, granularity: 'hour' },
        { field: end, granularity: 'hour' },
      ]).map((one) => [one[start], one[end]]),
    ).toEqual([
      [test.from, test.handover],
      [test.handover, test.to],
    ]);
  },
);

it.each(STAMPED_SOURCES)(
  'preserves $source timestamps across a driver handover',
  ({ source, start, end }) => {
    const test = handoverCase(start, end);
    const split = (input: Raw, levels = [{ field: 'driverId' }]) =>
      splitDriverIntervals(
        [input],
        { ...spec(levels), source } as never,
        levels as never,
        FLEET_CATALOG,
      );
    const parts = split(test.row);
    expect(parts.map((one) => [one.driverName, one[start], one[end]])).toEqual([
      ['One', test.from, test.to],
      ['Two', test.from, test.to],
    ]);
    expect(aggregate(parts, { field: start, agg: 'min' })).toBe(test.from);

    const control = split({
      ...test.row,
      driverSpans: [{ ...test.spans[0]!, to: test.to }],
    });
    expect(control.map((one) => [one[start], one[end]])).toEqual([[test.from, test.to]]);

    expect(aggregate(control, { field: start, agg: 'min' })).toBe(test.from);

    const unstamped = split({ ...test.row, [start]: undefined, [end]: null });
    expect(unstamped.map((one) => [one[start], one[end]])).toEqual([
      [undefined, null],
      [undefined, null],
    ]);
  },
);

it.each(STAMPED_SOURCES)(
  'groups $source by its clipped part boundaries',
  ({ source, start, end }) => {
    const test = handoverCase(start, end);
    const parts = (field: string) =>
      splitDriverIntervals(
        [test.row],
        { ...spec([{ field, granularity: 'hour' }] as never), source } as never,
        [{ field, granularity: 'hour' }] as never,
        FLEET_CATALOG,
      );
    expect(parts(start).map((one) => one[start])).toEqual([test.from, test.handover]);
    expect(parts(end).map((one) => one[end])).toEqual([test.handover, test.to]);

    const unstamped = { ...test.row, [start]: undefined, [end]: undefined };
    const missing = splitDriverIntervals(
      [unstamped],
      { ...spec([{ field: start, granularity: 'hour' }] as never), source } as never,
      [{ field: start, granularity: 'hour' }] as never,
      FLEET_CATALOG,
    );
    expect(missing.map((one) => one[start])).toEqual([undefined, undefined]);
  },
);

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
