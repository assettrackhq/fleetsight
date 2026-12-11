// A review is one step: the card's new state and the lines it adds to the thread land together.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { event, eventComment, vehicle } = await import('../../db/schema.js');
const { reviewEvent } = await import('./index.js');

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

const status = async () =>
  (await db.select().from(event).where(eq(event.id, 'ev-1')))[0]?.reviewStatus;
const thread = async () =>
  (await db.select().from(eventComment).where(eq(eventComment.eventId, 'ev-1'))).map(
    (row) => row.body,
  );

it('leaves the card as it was when its thread line cannot be written', async () => {
  const before = await status();
  const broken = { id: 'u1', name: null as unknown as string };
  await expect(reviewEvent('ev-1', { status: 'done' }, broken)).rejects.toThrow();
  expect(await status()).toBe(before);
  expect(await thread()).toEqual([]);
});

it('tells each of two concurrent reviews as the move it was', async () => {
  const actor = { id: 'u1', name: 'Una' };
  await Promise.all([
    reviewEvent('ev-1', { status: 'in_review' }, actor),
    reviewEvent('ev-1', { status: 'in_review' }, actor),
  ]);
  /// The second one finds the card already there, so it moved nothing and says nothing.
  expect(await thread()).toEqual(['in_review']);
});
