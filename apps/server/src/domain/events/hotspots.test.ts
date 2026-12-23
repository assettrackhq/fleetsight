// The map's hotspots and a report grouped by place are one count over the same hexagons.
import { NO_PLACE } from '@routly/contract';
import { expect, it, vi } from 'vitest';

const { env } = await import('../../config/env.js');
const { db } = await import('../../db/client.js');
const { event, place, vehicle } = await import('../../db/schema.js');
const { hotspots } = await import('./index.js');
const { searchEvents } = await import('./events.js');
const { runReport } = await import('../dashboards/index.js');

/// Only a spot in the cache has an address here: every lookup fails.
(env as { geocoderUrl: string }).geocoderUrl = 'http://geocoder.test';
vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));

const DAY = '2026-03-02';
const JUNCTION = { lat: 57.7089, lon: 11.9746 };
const YARD = { lat: 57.6512, lon: 12.0133 };

await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van A' });
let made = 0;
const add = (
  n: number,
  type: string,
  at: { lat: number | null; lon: number | null },
  patch: Partial<typeof event.$inferInsert> = {},
) =>
  db.insert(event).values(
    Array.from({ length: n }, () => {
      made += 1;
      return {
        id: `ev-${made}`,
        key: `ev-${made}`,
        ident: 'cam-1',
        vehicleId: 'veh-1',
        type,
        occurredAt: new Date(`${DAY}T10:00:00Z`),
        receivedAt: new Date(`${DAY}T10:00:00Z`),
        onBoard: made % 2 === 0,
        ...at,
        ...patch,
      };
    }),
  );

await db.insert(place).values({ key: '57.7089,11.9746', address: 'Main Street 7, Town' });
await add(3, 'harsh_brake', JUNCTION);
/// Some thirty metres on: the same hexagon, another spot.
await add(1, 'harsh_brake', { lat: 57.7091, lon: 11.9748 });
await add(2, 'harsh_brake', YARD);
await add(5, 'speeding', YARD);
await add(4, 'harsh_brake', { lat: null, lon: null });
await add(4, 'harsh_brake', { lat: 0, lon: 0 });
await add(4, 'harsh_brake', { lat: 91, lon: 12 });
await add(4, 'harsh_brake', { lat: 57.7, lon: -181 });
/// Of a deleted unit: a report asks about units, so it counts in neither.
await add(9, 'harsh_brake', YARD, { vehicleId: null });
await add(9, 'harsh_brake', YARD, { occurredAt: new Date('2026-02-20T10:00:00Z') });

const counts = async (query: Record<string, string>) =>
  (await hotspots({ from: DAY, to: DAY, ...query }, 'UTC')).hotspots.map((one) => one.events);

it('counts the events with a fix of the days and the type asked for, densest first', async () => {
  expect(await counts({})).toEqual([7, 4]);
  expect(await counts({ type: 'harsh_brake' })).toEqual([4, 2]);
  expect(await counts({ type: 'speeding' })).toEqual([5]);
  expect(await counts({ from: '2026-02-20', to: '2026-02-20' })).toEqual([9]);
});

it('outlines a hexagon around the events and names it by their address', async () => {
  const [first] = (await hotspots({ from: DAY, to: DAY, type: 'harsh_brake' }, 'UTC')).hotspots;
  expect(first?.address).toBe('Main Street 7, Town');
  expect(first?.corners).toHaveLength(6);
  const lons = first!.corners.map(({ lon }) => lon);
  expect(Math.min(...lons)).toBeLessThan(JUNCTION.lon);
  expect(Math.max(...lons)).toBeGreaterThan(JUNCTION.lon);
});

it('answers at most ten hexagons and still counts the rest', async () => {
  const day = '2026-04-01';
  for (let i = 0; i < 12; i += 1)
    await add(1, 'idle', { lat: 58 + i / 10, lon: 12 }, { occurredAt: new Date(`${day}T10:00Z`) });
  const answer = await hotspots({ from: day, to: day }, 'UTC');
  expect(answer.hotspots).toHaveLength(10);
  expect(answer.events).toBe(12);
});

const reported = async (day: string, type: string) => {
  const report = await runReport(
    {
      spec: {
        source: 'events',
        filter: [
          { field: 'type', op: '=', value: type },
          { field: 'place', op: '!=', value: NO_PLACE },
        ],
        groupBy: [{ field: 'place' }],
        metrics: [{ field: 'events', agg: 'sum' }],
        columns: ['place', 'events'],
        sort: [{ by: 'events', dir: 'desc' }],
        limit: 10,
      },
      from: day,
      to: day,
    },
    'UTC',
  );
  if ('error' in report) throw new Error(report.error);
  return report.rows;
};
const mapped = async (day: string, type: string) =>
  (await hotspots({ from: day, to: day, type }, 'UTC')).hotspots.map(({ name, events }) => ({
    place: name,
    events,
  }));

it('is what a report on events grouped by place says', async () => {
  expect(await reported(DAY, 'harsh_brake')).toEqual(await mapped(DAY, 'harsh_brake'));
});

it('names a place in a report by the units it is about, not by others there', async () => {
  const day = '2026-06-01';
  const occurredAt = new Date(`${day}T10:00:00Z`);
  await db.insert(vehicle).values({ id: 'veh-2', ident: 'cam-2', name: 'Van B' });
  /// Van B's three events at the known address outnumber Van A's one beside it.
  await add(3, 'idle', JUNCTION, { occurredAt, vehicleId: 'veh-2' });
  await add(1, 'idle', { lat: 57.7091, lon: 11.9748 }, { occurredAt });
  const place = async (unitIds: string[]) => {
    const spec = {
      source: 'events',
      filter: [{ field: 'unitId', op: 'in', value: ['veh-1', 'veh-2'] }],
      columns: ['place'],
    };
    const report = await runReport({ spec, from: day, to: day, unitIds }, 'UTC');
    if ('error' in report) throw new Error(report.error);
    return report.rows[0]?.place;
  };
  expect(await place(['veh-1', 'veh-2'])).toMatch(/^Main Street 7, Town/);
  expect(await place(['veh-1'])).toMatch(/^near Gothenburg · 57\.\d{4}, 11\.\d{4}$/);
});

it('keeps the ten a report keeps when more places than that have one count', async () => {
  const day = '2026-05-01';
  /// Southwards, two to a minute, each after an event of another type in the reverse order.
  for (let i = 0; i < 14; i += 1) {
    const at = (minute: number) => ({
      occurredAt: new Date(Date.parse(`${day}T10:00:00Z`) + minute * 60_000),
    });
    const spot = { lat: 60 - i / 10, lon: 12 };
    await add(1, 'speeding', spot, at(-i));
    await add(1, 'idle', spot, at(Math.floor(i / 2)));
  }
  const map = await mapped(day, 'idle');
  expect(map).toHaveLength(10);
  expect(await reported(day, 'idle')).toEqual(map);
});

it('keeps the return to March 4 in Casey out of both parts of March 5', async () => {
  const zone = 'Antarctica/Casey';
  for (const [hour, type] of [
    [13, 'first'],
    [15, 'returned'],
    [16, 'second'],
  ] as const) {
    await add(1, type, JUNCTION, {
      occurredAt: new Date(`2010-03-04T${hour}:00:00Z`),
      onBoard: true,
    });
  }
  for (const [day, expected] of [
    ['2010-03-04', ['returned']],
    ['2010-03-05', ['first', 'second']],
  ] as const) {
    const window = { from: day, to: day };
    expect((await searchEvents(window, zone)).total).toBe(expected.length);
    const map = await hotspots(window, zone);
    expect(map.hotspots.map((p) => p.events)).toEqual([expected.length]);
    const report = await runReport(
      { spec: { source: 'events', columns: ['type'] }, ...window },
      zone,
    );
    if ('error' in report) throw new Error(report.error);
    expect(report.rows.map((row) => row.type)).toEqual(expected);
  }
});
