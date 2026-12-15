// A pull an alert asks for lands on the card the alert made, and never moves a clip off a card
// somebody else's pull already holds.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { event, sdRequest, vehicle } = await import('../../db/schema.js');
const { requestFootage } = await import('./index.js');

await db.insert(vehicle).values({ id: 'van', ident: 'cam-van', name: 'Van 7' });
const AT = new Date('2026-12-15T12:00:00Z');
await db.insert(event).values(
  ['e-0', 'e-1'].map((id) => ({
    id,
    key: id,
    ident: 'cam-van',
    vehicleId: 'van',
    type: 'alert',
    severity: 5,
    occurredAt: AT,
    receivedAt: AT,
  })),
);
const actor = { id: null, name: 'Speeding' };
const ask = (minute: number) => ({
  vehicleId: 'van',
  channels: [1],
  from: new Date(AT.getTime() + minute * 60_000).toISOString(),
  to: new Date(AT.getTime() + minute * 60_000 + 30_000).toISOString(),
});
const rowsOf = async (from: string) =>
  await db
    .select()
    .from(sdRequest)
    .where(eq(sdRequest.from, new Date(from)));

it('files a new pull on the card it is given, and an identical one adopts it once', async () => {
  const bare = await requestFootage(ask(0), actor);
  expect(bare).toMatchObject({ eventId: null });
  const first = await requestFootage(ask(0), actor, 'e-1');
  const again = await requestFootage(ask(0), actor, 'e-1');
  expect(first).toMatchObject({ eventId: 'e-1' });
  expect(again).toMatchObject({ id: (first as { id: string }).id, eventId: 'e-1' });
  expect((await rowsOf(ask(0).from)).map((row) => row.eventId)).toEqual(['e-1']);

  expect(await requestFootage(ask(5), actor, 'e-1')).toMatchObject({ eventId: 'e-1' });
  expect((await rowsOf(ask(5).from)).map((row) => row.eventId)).toEqual(['e-1']);
});

it('leaves an open pull on the card it already holds', async () => {
  await requestFootage(ask(10), actor, 'e-0');
  const asked = await requestFootage(ask(10), actor, 'e-1');
  expect(asked).toMatchObject({ eventId: 'e-0' });
  expect((await rowsOf(ask(10).from)).map((row) => row.eventId)).toEqual(['e-0']);
});
