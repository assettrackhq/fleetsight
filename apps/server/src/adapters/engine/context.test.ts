// The engine context against a throwaway database: state round-trips, TTL expiry, idempotence.
// Intervals are keyed on NOT NULL partition, so a null partition must collide with an empty one.

import { expect, it } from 'vitest';

// The database handle opens on import and reads this, so it is set before anything is imported.

const { and, eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { calcState, interval, vehicle } = await import('../../db/schema.js');
const { engineContext } = await import('./context.js');

await db.insert(vehicle).values({ id: 'veh-1', name: 'A Van', ident: 'device-1' });
await db.insert(vehicle).values({ id: 'veh-2', name: 'B Van', ident: 'device-2' });

const BEGIN = new Date('2026-01-01T09:00:00Z');
const END = new Date('2026-01-01T09:10:00Z');

it('round-trips state nested device then name', async () => {
  await engineContext.states.setBatch([
    { calculatorName: 'idle', deviceKey: 'veh-state-1', state: { since: 1 } },
    { calculatorName: 'parking', deviceKey: 'veh-state-2', state: { zone: 'a' } },
  ]);

  const states = await engineContext.states.getBatch<{ since: number }>(['idle'], ['veh-state-1']);

  expect(states.get('veh-state-1')?.get('idle')).toEqual({ since: 1 });
  expect(states.get('veh-state-2')).toBeUndefined();
});

it('reads a state row as absent once its TTL has elapsed', async () => {
  await engineContext.states.setBatch([
    {
      calculatorName: 'speeding',
      deviceKey: 'veh-expired',
      state: { open: true },
      ttlSeconds: 60,
    },
  ]);

  await db
    .update(calcState)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(and(eq(calcState.deviceKey, 'veh-expired'), eq(calcState.name, 'speeding')));

  const states = await engineContext.states.getBatch(['speeding'], ['veh-expired']);

  expect(states.get('veh-expired')).toBeUndefined();
});

it('stores the same interval once, and a replay does not throw', async () => {
  const record = {
    tenantId: 'tenant-1',
    deviceId: 'veh-1',
    type: 'idle',
    severity: 'LOW' as const,
    begin: BEGIN,
    end: END,
    partition: 'engine',
    metrics: { duration: 600 },
  };

  await engineContext.intervals.write([record]);
  await expect(engineContext.intervals.write([record])).resolves.toBeUndefined();

  const rows = await db
    .select()
    .from(interval)
    .where(and(eq(interval.vehicleId, 'veh-1'), eq(interval.type, 'idle')));

  expect(rows).toHaveLength(1);
  expect(rows[0]?.metrics).toEqual({ duration: 600 });
});

it('treats a null partition and an empty one as the same interval', async () => {
  const base = {
    tenantId: 'tenant-1',
    deviceId: 'veh-2',
    type: 'stop',
    severity: 'LOW' as const,
    begin: BEGIN,
    end: END,
    metrics: { duration: 300 },
  };

  await engineContext.intervals.write([{ ...base, partition: null }]);
  await engineContext.intervals.write([{ ...base, partition: '' }]);

  const rows = await db
    .select()
    .from(interval)
    .where(and(eq(interval.vehicleId, 'veh-2'), eq(interval.type, 'stop')));

  expect(rows).toHaveLength(1);
});
