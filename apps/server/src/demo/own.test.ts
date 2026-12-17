// That a stand filled into an organisation with a fleet of its own leaves that fleet alone: its
// cards stay as they were, no clip of it is shared and no demo card lands on its drivers.

import { expect, it, vi } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { driverIdent, event, vehicle } = await import('../db/schema.js');
const { createDriver } = await import('../domain/drivers/index.js');
const { fillDemo } = await import('./index.js');

const NOW = Date.parse('2026-12-09T10:30:00Z');
vi.useFakeTimers({ now: NOW, toFake: ['Date'] });

await db.insert(vehicle).values({ id: 'real-1', ident: 'real-cam-1', name: 'Real truck' });
await db.insert(event).values({
  id: 'real-card',
  key: 'real-card',
  ident: 'real-cam-1',
  vehicleId: 'real-1',
  type: 'phone_use',
  severity: 2,
  onBoard: true,
  occurredAt: new Date('2026-12-07T10:00:00Z'),
  receivedAt: new Date('2026-12-07T10:00:00Z'),
});
const real = await createDriver({ name: 'Real Driver' });
if ('error' in real) throw new Error(real.error);
await fillDemo({ units: 4, days: 4, seed: 7 });

it('works only the stand’s own cards', async () => {
  const [card] = await db.select().from(event).where(eq(event.id, 'real-card'));
  expect(card).toMatchObject({ reviewStatus: 'new', assigneeId: null, outcome: null });
});

it('puts no tachograph card on a driver the organisation already had', async () => {
  expect(await db.select().from(driverIdent).where(eq(driverIdent.driverId, real.id))).toEqual([]);
});
