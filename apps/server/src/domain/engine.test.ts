import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { event, vehicle } = await import('../db/schema.js');
const { parseSpec, runSpec } = await import('./dashboards/report.js');

await db.insert(vehicle).values([
  { id: 'a', ident: 'cam-a', name: 'Van A' },
  { id: 'b', ident: 'cam-b', name: 'Van B' },
]);

let made = 0;
const addEvent = async (vehicleId: string, type: string, at: string, severity: number) => {
  made += 1;
  await db.insert(event).values({
    id: `ev-${made}`,
    key: `key-ev-${made}`,
    ident: `cam-${vehicleId}`,
    vehicleId,
    type,
    severity,
    detail: { byAlert: true },
    occurredAt: new Date(at),
    receivedAt: new Date(at),
  });
};

/// March the 2nd 2026 is a Monday, the 3rd a Tuesday; April is the month with nothing in it.
await addEvent('a', 'harsh_brake', '2026-03-02T09:10:00Z', 1);
await addEvent('a', 'harsh_brake', '2026-03-02T09:50:00Z', 2);
await addEvent('a', 'overspeed', '2026-03-02T11:05:00Z', 3);
await addEvent('b', 'overspeed', '2026-03-03T09:30:00Z', 4);
await addEvent('b', 'lens_blocked', '2026-05-04T09:30:00Z', 5);

const MARCH = { from: '2026-03-02', to: '2026-03-03' };
const answer = async (spec: unknown) => {
  const parsed = parseSpec(spec);
  if ('error' in parsed) throw new Error(parsed.error);
  return await runSpec(parsed.spec, 'UTC');
};
const refusal = (spec: unknown) => {
  const parsed = parseSpec(spec);
  return 'error' in parsed ? parsed.error : 'no refusal';
};

it('reads a filter as a tree, so one widget can ask two questions at once', async () => {
  /// Every harsh brake, plus the overspeeds of one van: a flat list of conditions cannot say this.
  const result = await answer({
    source: 'events',
    window: MARCH,
    filter: [
      {
        any: [
          { field: 'type', op: '=', value: 'harsh_brake' },
          {
            all: [
              { field: 'type', op: '=', value: 'overspeed' },
              { field: 'unitId', op: '=', value: 'b' },
            ],
          },
        ],
      },
    ],
    groupBy: [{ field: 'type' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  expect(result.rows).toEqual([
    { type: 'harsh_brake', events: 2 },
    { type: 'overspeed', events: 1 },
  ]);
});

it('buckets a time by the hour, the weekday and the month it is asked for', async () => {
  const byHour = await answer({
    source: 'events',
    window: MARCH,
    filter: [{ field: 'unitId', op: '=', value: 'a' }],
    groupBy: [{ field: 'at', granularity: 'hour' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  expect(byHour.rows).toEqual([
    { at: '2026-03-02 09', events: 2 },
    { at: '2026-03-02 11', events: 1 },
  ]);

  const byWeekday = await answer({
    source: 'events',
    window: MARCH,
    groupBy: [{ field: 'at', granularity: 'weekday' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  expect(byWeekday.rows).toEqual([
    { at: 'Mon', events: 3 },
    { at: 'Tue', events: 1 },
  ]);

  const byMonth = await answer({
    source: 'events',
    window: { from: '2026-03-01', to: '2026-05-31' },
    groupBy: [{ field: 'at', granularity: 'month' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  expect(byMonth.rows).toEqual([
    { at: '2026-03', events: 4 },
    { at: '2026-05', events: 1 },
  ]);
});

it('fills in the empty buckets of a dense grouping, month by month', async () => {
  const result = await answer({
    source: 'events',
    window: { from: '2026-03-01', to: '2026-05-31' },
    groupBy: [{ field: 'at', granularity: 'month' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
    dense: true,
  });
  /// April is the point: a month nothing happened in is a row of zeros, not a gap in the line.
  expect(result.rows).toEqual([
    { at: '2026-03', events: 4 },
    { at: '2026-04', events: 0 },
    { at: '2026-05', events: 1 },
  ]);
});

it('groups two levels deep, time outermost', async () => {
  const result = await answer({
    source: 'events',
    window: MARCH,
    groupBy: ['unit', { field: 'at', granularity: 'day' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  expect(result.rows).toEqual([
    { unit: 'Van A', at: '2026-03-02', events: 3 },
    { unit: 'Van B', at: '2026-03-03', events: 1 },
  ]);
});

it('answers with a value out of the group, not a measure of it', async () => {
  const result = await answer({
    source: 'events',
    window: MARCH,
    filter: [{ field: 'unitId', op: '=', value: 'a' }],
    groupBy: [{ field: 'day' }],
    metrics: [
      { field: 'type', agg: 'first', as: 'firstType' },
      { field: 'type', agg: 'last', as: 'lastType' },
      { field: 'severity', agg: 'max', as: 'worst' },
    ],
  });
  expect(result.rows).toEqual([
    { day: '2026-03-02', firstType: 'harsh_brake', lastType: 'overspeed', worst: 3 },
  ]);
});

it('refuses a grouping no table could be read as', async () => {
  const three = {
    source: 'events',
    window: MARCH,
    groupBy: ['unit', { field: 'day' }, { field: 'type' }],
  };
  expect(refusal(three)).toBe('groupBy: at most 2 levels');
  expect(
    refusal({
      source: 'events',
      window: MARCH,
      groupBy: [{ field: 'type', granularity: 'month' }],
    }),
  ).toBe('granularity: type is not a time');
  expect(
    refusal({
      source: 'events',
      window: MARCH,
      groupBy: [{ field: 'at', granularity: 'fortnight' }],
    }),
  ).toBe('granularity: hour, day, week, month, weekday');
  expect(refusal({ source: 'events', window: MARCH, groupBy: [{ field: 'speedKmh' }] })).toBe(
    'groupBy: speedKmh is a measure',
  );
});
