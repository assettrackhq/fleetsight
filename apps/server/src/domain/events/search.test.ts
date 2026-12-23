// A search input that names no real moment or page is answered like one that names none, and a
// page of cards reads every address it shows in one call.
import { expect, it, vi } from 'vitest';

const looked = vi.hoisted(() => ({
  calls: 0,
  spots: [] as { lat: number; lon: number }[],
}));
vi.mock('../core/index.js', async (original) => {
  const real = await original<typeof import('../core/index.js')>();
  return {
    ...real,
    addressesAt: async (spots: { lat: number; lon: number }[]) => {
      looked.calls += 1;
      looked.spots = spots;
      return await real.addressesAt(spots);
    },
  };
});

const { db } = await import('../../db/client.js');
const { event, vehicle } = await import('../../db/schema.js');
const { addressAt } = await import('../core/index.js');
const { searchEvents } = await import('./index.js');

await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van A' });
await db.insert(event).values([
  {
    id: 'ev-1',
    key: 'ev-1',
    ident: 'cam-1',
    vehicleId: 'veh-1',
    type: 'harsh_brake',
    severity: 2,
    occurredAt: new Date(),
    receivedAt: new Date(),
    onBoard: true,
  },
  ...[
    ['ev-2', 59.33, 18.06],
    ['ev-3', 59.34, 18.07],
    ['ev-4', 59.35, 18.08],
  ].map(([id, lat, lon]) => ({
    id: id as string,
    key: id as string,
    ident: 'cam-1',
    vehicleId: 'veh-1',
    type: 'harsh_brake',
    severity: 2,
    lat: lat as number,
    lon: lon as number,
    occurredAt: new Date(),
    receivedAt: new Date(),
    onBoard: true,
  })),
]);

it('reads an impossible date as no date', async () => {
  for (const from of ['99999999999999999', '2026-02-30']) {
    const found = await searchEvents({ from }, 'UTC');
    expect(found.total, from).toBe(4);
  }
  expect((await searchEvents({ to: '2026-02-30' }, 'UTC')).total).toBe(4);
});

it('clamps a page past what an offset can hold', async () => {
  const found = await searchEvents({ page: '1e18' }, 'UTC');
  expect(found.events).toEqual([]);
  expect(found.page).toBeLessThanOrEqual(100_000);
});

it('looks a page of cards up in one address call, with the addresses it always showed', async () => {
  looked.calls = 0;
  looked.spots = [];
  const found = await searchEvents({ pageSize: '10' }, 'UTC');
  expect(found.events).toHaveLength(4);
  expect(looked.calls).toBe(1);
  expect(looked.spots).toHaveLength(4);
  expect(looked.spots.filter((spot) => spot.lat === 59.33 && spot.lon === 18.06)).toEqual([
    { lat: 59.33, lon: 18.06 },
  ]);
  for (const card of found.events) {
    const { latitude, longitude } = card.event.position;
    if (latitude === null || longitude === null) continue;
    expect(card.event.address).toBe(await addressAt(latitude, longitude));
  }
  expect(looked.calls).toBe(1);
});
