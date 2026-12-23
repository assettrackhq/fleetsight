// Which cards a woken browser may be shown: on the board, landed since it asked, and not already old
// when they landed.
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { event, vehicle } = await import('../../db/schema.js');
const { alertsSince } = await import('./alerts.js');

const HOUR = 60 * 60 * 1000;

it('picks what was carded and still fresh when it landed, and nothing else', async () => {
  const now = Date.now();
  await db.insert(vehicle).values({ id: 'v1', ident: 'dev-1', name: 'Van 1' });
  const card = (
    id: string,
    landed: number,
    fields: { onBoard?: boolean; lateMs?: number } = {},
  ) => ({
    id,
    key: `gw-${id}`,
    ident: 'dev-1',
    vehicleId: 'v1',
    type: 'phone_use',
    severity: 3,
    occurredAt: new Date(landed - (fields.lateMs ?? 60_000)),
    receivedAt: new Date(landed),
    ingestedAt: new Date(landed),
    onBoard: fields.onBoard ?? true,
  });
  await db
    .insert(event)
    .values([
      card('worth', now - HOUR),
      card('record', now - HOUR, { onBoard: false }),
      card('stale', now - HOUR, { lateMs: 9 * HOUR }),
      card('before', now - 3 * HOUR),
      card('last-week', now - 7 * 24 * HOUR),
    ]);
  const ids = async (since: number) =>
    (await alertsSince(new Date(since), new Date(now))).map((one) => one.id);
  expect(await ids(now - 2 * HOUR)).toEqual(['worth']);
  expect(await ids(0)).toEqual(['before', 'worth']);
});
