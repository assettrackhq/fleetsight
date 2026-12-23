// The map's hotspots and a report grouped by place are one count over the same hexagons.
import { NO_PLACE } from '@routly/contract';
import { expect, it, vi } from 'vitest';

const { env } = await import('../../config/env.js');
const { db } = await import('../../db/client.js');
const { event, place, vehicle } = await import('../../db/schema.js');
const { hotspots } = await import('./index.js');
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

it('is what a report on events grouped by place says', async () => {
  const report = await runReport(
    {
      spec: {
        source: 'events',
        filter: [
          { field: 'type', op: '=', value: 'harsh_brake' },
          { field: 'place', op: '!=', value: NO_PLACE },
        ],
        groupBy: [{ field: 'place' }],
        metrics: [{ field: 'events', agg: 'sum' }],
        columns: ['place', 'events'],
        sort: [{ by: 'events', dir: 'desc' }],
        limit: 10,
      },
      from: DAY,
      to: DAY,
    },
    'UTC',
  );
  if ('error' in report) throw new Error(report.error);
  const map = await hotspots({ from: DAY, to: DAY, type: 'harsh_brake' }, 'UTC');
  expect(report.rows).toEqual(map.hotspots.map(({ name, events }) => ({ place: name, events })));
});
