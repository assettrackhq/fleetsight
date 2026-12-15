// The sweep that closes a camera's connection once its gateway stops reporting it.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { closeQuietConnections } = await import('./index.js');

it('disconnects a camera quiet past the idle timeout and grace, and only that one', async () => {
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const quiet = limits.connection.sessionIdle + limits.connection.reportGrace;
  await db.insert(vehicle).values([
    {
      id: 'v-quiet',
      ident: 'i-quiet',
      name: 'quiet',
      connected: true,
      lastActiveAt: ago(quiet + 1000),
    },
    {
      id: 'v-live',
      ident: 'i-live',
      name: 'live',
      connected: true,
      lastActiveAt: ago(quiet - 60_000),
    },
    // Before lastActiveAt was kept: the last time the unit was heard stands in for it.
    { id: 'v-old', ident: 'i-old', name: 'old', connected: true, lastSeenAt: ago(quiet + 1000) },
    { id: 'v-seen', ident: 'i-seen', name: 'seen', connected: true, lastSeenAt: ago(1000) },
    { id: 'v-off', ident: 'i-off', name: 'off', connected: false, lastActiveAt: ago(quiet * 2) },
  ]);

  expect(await closeQuietConnections(now)).toHaveLength(2);
  const rows = await db.select({ id: vehicle.id, connected: vehicle.connected }).from(vehicle);
  const on = rows.filter((r) => r.connected).map((r) => r.id);
  expect(on.sort()).toEqual(['v-live', 'v-seen']);
  expect(await closeQuietConnections(now)).toHaveLength(0);
  const [kept] = await db.select().from(vehicle).where(eq(vehicle.id, 'v-quiet'));
  expect(kept?.lastActiveAt?.getTime()).toBe(ago(quiet + 1000).getTime());
});
