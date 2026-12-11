import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { audit, event, interval, tripComment, vehicle } = await import('../db/schema.js');
const { HANDLERS } = await import('./handlers.js');

const CALLER = {
  key: { id: 'key-1', name: 'Nightly digest', role: 'owner' },
} as unknown as Parameters<NonNullable<(typeof HANDLERS)['comment_on_trip']>['run']>[1];

const run = async (tool: string, input: Record<string, unknown>) => {
  const answer = await HANDLERS[tool]!.run(input, CALLER);
  return { answer, data: (answer.structuredContent ?? {}) as Record<string, unknown> };
};

const BEGIN = '2026-03-02T08:00:00.000Z';
await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van A' });
await db.insert(interval).values({
  id: 'trip-1',
  vehicleId: 'veh-1',
  type: 'trip',
  begin: new Date(BEGIN),
  end: new Date('2026-03-02T09:00:00.000Z'),
  metrics: {},
});
await db.insert(event).values({
  id: 'ev-1',
  key: 'ev-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  type: 'harsh_brake',
  occurredAt: new Date('2026-03-02T08:30:00.000Z'),
  receivedAt: new Date('2026-03-02T08:30:00.000Z'),
});

it('adds a line to a trip thread once per key, and reads the trip back whole', async () => {
  const input = { unitId: 'veh-1', begin: BEGIN, text: 'Fuel stop.', idempotencyKey: 't-1' };
  const first = await run('comment_on_trip', input);
  expect(first.answer.isError).toBeUndefined();
  expect(first.data).toMatchObject({ authorName: 'Nightly digest (key)', body: 'Fuel stop.' });
  const last = (await db.select().from(audit)).at(-1);
  expect(last).toMatchObject({ action: 'trip.comment', target: `veh-1@${BEGIN}` });

  expect((await run('comment_on_trip', input)).data.replayed).toBe(true);
  expect(await db.select().from(tripComment)).toHaveLength(1);

  const read = await run('get_trip_thread', { unitId: 'veh-1', begin: BEGIN });
  expect(read.answer.isError).toBeUndefined();
  expect(read.data).toMatchObject({
    trip: { begin: BEGIN, purpose: null },
    thread: [{ kind: 'comment', body: 'Fuel stop.', eventId: null }],
    events: [{ id: 'ev-1' }],
  });
});

it('points a wrong trip or an empty line at what to send instead', async () => {
  const gone = await run('get_trip_thread', { unitId: 'veh-1', begin: '2026-03-02T08:01:00Z' });
  expect(gone.data).toMatchObject({ code: 'not_found' });
  expect(String(gone.data.hint)).toContain('list_trips');
  const empty = await run('comment_on_trip', { unitId: 'veh-1', begin: BEGIN, text: ' ' });
  expect(empty.data).toMatchObject({ code: 'bad_request' });
  const bad = await run('comment_on_trip', { unitId: 'veh-1', begin: 'soon', text: 'Hi' });
  expect(bad.data).toMatchObject({ code: 'not_found' });
});
