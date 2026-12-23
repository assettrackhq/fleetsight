// A search input that names no real moment or page is answered like one that names none.
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { event, vehicle } = await import('../../db/schema.js');
const { searchEvents } = await import('./index.js');

await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van A' });
await db.insert(event).values({
  id: 'ev-1',
  key: 'ev-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  type: 'harsh_brake',
  severity: 2,
  occurredAt: new Date(),
  receivedAt: new Date(),
  onBoard: true,
});

it('reads an impossible date as no date', async () => {
  for (const from of ['99999999999999999', '2026-02-30']) {
    const found = await searchEvents({ from }, 'UTC');
    expect(found.total, from).toBe(1);
  }
  expect((await searchEvents({ to: '2026-02-30' }, 'UTC')).total).toBe(1);
});

it('clamps a page past what an offset can hold', async () => {
  const found = await searchEvents({ page: '1e18' }, 'UTC');
  expect(found.events).toEqual([]);
  expect(found.page).toBeLessThanOrEqual(100_000);
});
