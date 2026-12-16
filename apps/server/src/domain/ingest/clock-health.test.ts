// The zone a camera's clock runs in arrives with its health and is kept on the unit, newest
// notice standing: an older one delivered late does not undo a person's pin.
import type { IngestBatch } from '@fleetsight/contract';
import { expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { vehicle } = await import('../../db/schema.js');
const { apply } = await import('./ingest.js');

await db.insert(vehicle).values({ id: 'veh-clock', ident: 'clock-cam', name: 'Clock' });

const health = (at: string, clockOffsetMinutes?: number, clockSource?: string) =>
  apply({
    gateway: 't',
    sentAt: new Date().toISOString(),
    health: [{ ident: 'clock-cam', at, clockOffsetMinutes, clockSource }],
  } as unknown as IngestBatch);

const stored = async () => {
  const [row] = await db
    .select({ offset: vehicle.cameraClockOffsetMin, source: vehicle.cameraClockSource })
    .from(vehicle)
    .where(eq(vehicle.id, 'veh-clock'));
  return row;
};

it('keeps the clock zone the gateway reports, newest first', async () => {
  expect(await stored()).toEqual({ offset: null, source: null });
  await health('2026-12-16T15:38:27Z', 60, 'declared');
  expect(await stored()).toEqual({ offset: 60, source: 'declared' });

  await health('2026-12-16T15:40:00Z', 120, 'pinned');
  await health('2026-12-16T15:39:00Z', 480, 'declared');
  expect(await stored()).toEqual({ offset: 120, source: 'pinned' });

  await health('2026-12-16T15:41:00Z');
  expect(await stored()).toEqual({ offset: 120, source: 'pinned' });
});
