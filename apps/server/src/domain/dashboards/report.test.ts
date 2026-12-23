import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { event, vehicle } = await import('../../db/schema.js');
const { reportTemplate } = await import('@routly/contract');
const { newMemo, parseSpec, runSpec } = await import('./report.js');

await db.insert(vehicle).values([
  { id: 'a', ident: 'cam-a', name: 'Van A' },
  { id: 'b', ident: 'cam-b', name: 'Van B' },
]);

let made = 0;
const addEvent = async (vehicleId: string, type: string, at: string) => {
  made += 1;
  await db.insert(event).values({
    id: `ev-${made}`,
    key: `key-ev-${made}`,
    ident: `cam-${vehicleId}`,
    vehicleId,
    type,
    severity: 1,
    occurredAt: new Date(at),
    receivedAt: new Date(at),
  });
};

/// March the 2nd 2026 is a Monday; April is the month with nothing in it.
await addEvent('a', 'harsh_brake', '2026-03-02T09:10:00Z');
await addEvent('a', 'harsh_brake', '2026-03-02T09:50:00Z');
await addEvent('b', 'overspeed', '2026-03-03T09:30:00Z');

const MARCH = { from: '2026-03-02', to: '2026-03-03' };
const APRIL = { from: '2026-04-02', to: '2026-04-03' };
const counted = (window: { from: string; to: string }) => ({
  source: 'events',
  window,
  groupBy: [{ field: 'type' }],
  metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
});
const answer = async (spec: unknown, memo?: ReturnType<typeof newMemo>) => {
  const parsed = parseSpec(spec);
  if ('error' in parsed) throw new Error(parsed.error);
  return await runSpec(parsed.spec, 'UTC', memo);
};

it('answers two widgets over one source from one dataset, and a different window from its own', async () => {
  const memo = newMemo();
  const first = await answer(counted(MARCH), memo);
  const second = await answer(counted(MARCH), memo);
  expect(first.rows).toEqual([
    { type: 'harsh_brake', events: 2 },
    { type: 'overspeed', events: 1 },
  ]);
  expect(second.rows).toEqual(first.rows);
  /// One dataset for the two, which is the whole point: the second widget read no rows of its own.
  expect(memo.data.size).toBe(1);

  /// April is the point: a window with nothing in it must build its own dataset, not read March's.
  expect((await answer(counted(APRIL), memo)).rows).toEqual([]);
  expect(memo.data.size).toBe(2);
});

it('runs a nested all/any filter the contract template accepts', async () => {
  const template = reportTemplate.parse({
    source: 'events',
    filter: [
      {
        all: [
          {
            any: [
              { field: 'type', op: '=', value: 'harsh_brake' },
              { field: 'type', op: '=', value: 'overspeed' },
            ],
          },
          { field: 'unitId', op: 'in', value: ['a'] },
        ],
      },
    ],
    groupBy: [{ field: 'type' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  const parsed = parseSpec({ ...template, window: MARCH });
  if ('error' in parsed) throw new Error(parsed.error);
  const result = await runSpec(parsed.spec, 'UTC');
  expect(result.rows).toEqual([{ type: 'harsh_brake', events: 2 }]);
});

it('answers a spec the same with a memo as without one', async () => {
  expect((await answer(counted(MARCH), newMemo())).rows).toEqual(
    (await answer(counted(MARCH))).rows,
  );
});

it('reads severity only from the records an alert graded', async () => {
  const day = new Date('2026-05-04T09:00:00Z');
  const row = (id: string, more: Partial<typeof event.$inferInsert> = {}) => ({
    id,
    key: id,
    ident: 'cam-a',
    vehicleId: 'a',
    type: 'fatigue',
    occurredAt: day,
    receivedAt: day,
    ...more,
  });
  const graded = { source: 'alert', type: 'alert', detail: { byAlert: true } };
  await db
    .insert(event)
    .values([
      row('sev-high', { ...graded, severity: 5 }),
      row('sev-off', { onBoard: false, severity: 2 }),
      row('sev-footage', { type: 'footage' }),
      row('sev-request', { type: 'footage_request' }),
      row('sev-live', { type: 'live_recording' }),
      row('sev-carded', { severity: 9 }),
    ]);
  const measured = async () =>
    (
      await answer({
        source: 'events',
        window: { from: '2026-05-04', to: '2026-05-04' },
        metrics: [
          { field: 'severity', agg: 'avg', as: 'mean' },
          { field: 'severity', agg: 'max', as: 'worst' },
          { field: 'events', agg: 'sum', as: 'events' },
        ],
      })
    ).rows;
  expect(await measured()).toEqual([{ mean: 5, worst: 5, events: 6 }]);
  await db.insert(event).values(row('sev-low', { ...graded, severity: 0 }));
  /// 2.5, which the field answers as a whole number: the 0 of a `low` alert is a level and counts.
  expect(await measured()).toEqual([{ mean: 3, worst: 5, events: 7 }]);
});
