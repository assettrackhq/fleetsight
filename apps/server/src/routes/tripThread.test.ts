import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const { audit, event, interval, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values([person('owner', 'owner'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  { id: 'v1', ident: 'c1', name: 'Van A' },
  { id: 'v2', ident: 'c2', name: 'Van B' },
]);

const BEGIN = '2026-05-04T08:00:00.000Z';
const END = '2026-05-04T09:00:00.000Z';
await db.insert(interval).values({
  id: 'trip-1',
  vehicleId: 'v1',
  type: 'trip',
  begin: new Date(BEGIN),
  end: new Date(END),
  metrics: {},
});

const card = (id: string, vehicleId: string, at: string, assigneeId: string | null = null) => ({
  id,
  key: id,
  ident: vehicleId === 'v1' ? 'c1' : 'c2',
  vehicleId,
  type: 'harsh_brake',
  occurredAt: new Date(at),
  receivedAt: new Date(at),
  assigneeId,
});
await db
  .insert(event)
  .values([
    card('in-1', 'v1', '2026-05-04T08:10:00.000Z'),
    card('in-2', 'v1', '2026-05-04T08:40:00.000Z', 'owner'),
    card('other-unit', 'v2', '2026-05-04T08:20:00.000Z'),
    card('parked', 'v1', '2026-05-04T12:00:00.000Z'),
    card('near', 'v1', '2026-05-04T12:00:30.000Z'),
    card('far', 'v1', '2026-05-04T12:05:00.000Z'),
  ]);
await db
  .insert(event)
  .values({ ...card('off-board', 'v1', '2026-05-04T08:30:00.000Z'), onBoard: false });

const app = buildApp(deps());

async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('owner');
const asViewer = await signIn('viewer');

const get = (cookie: string, path: string) => app.request(path, { headers: { cookie } });
const post = (cookie: string, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

type Related = { id: string; assigneeName: string | null };
type Line = { kind: string; body: string; eventId: string | null; authorName: string };
type Detail = { trip: { begin: string; end: string; purpose: string | null } | null };

it('gives a card in a trip that trip and the other cards of it, oldest first', async () => {
  const body = (await (await get(asViewer, '/v1/events/in-1')).json()) as Detail & {
    related: Related[];
  };
  expect(body.trip).toEqual({ begin: BEGIN, end: END, purpose: null });
  expect(body.related.map((e) => e.id)).toEqual(['in-2']);
  expect(body.related[0]?.assigneeName).toBe('owner');
});

it('gives a parked card no trip, and the cards within the minute either side', async () => {
  const body = (await (await get(asViewer, '/v1/events/parked')).json()) as Detail & {
    related: Related[];
  };
  expect(body.trip).toBeNull();
  expect(body.related.map((e) => e.id)).toEqual(['near']);
});

it('writes a purpose change and notes into the trip thread, each with an audit row', async () => {
  const set = { begin: BEGIN, purpose: 'business' };
  expect((await post(asOwner, '/v1/vehicles/v1/trips/purpose', set)).status).toBe(200);
  /// Leaving the purpose out is refused; only an explicit null clears it.
  expect((await post(asOwner, '/v1/vehicles/v1/trips/purpose', { begin: BEGIN })).status).toBe(400);
  /// The same purpose again changes nothing, so it adds no line.
  expect((await post(asOwner, '/v1/vehicles/v1/trips/purpose', set)).status).toBe(200);
  const first = { begin: BEGIN, body: 'client visit' };
  expect((await post(asOwner, '/v1/vehicles/v1/trips/comments', first)).status).toBe(201);

  const made = await post(asOwner, '/v1/vehicles/v1/trips/comments', {
    begin: BEGIN,
    body: ' fuel stop ',
  });
  expect(made.status).toBe(201);
  const line = (await made.json()) as Line;
  expect(line).toMatchObject({ kind: 'comment', body: 'fuel stop', eventId: null });

  const thread = (await (
    await get(asViewer, `/v1/vehicles/v1/trips/thread?begin=${BEGIN}`)
  ).json()) as {
    trip: { purpose: string | null };
    thread: Line[];
    events: Related[];
  };
  expect(thread.trip).toMatchObject({ purpose: 'business' });
  expect(thread.thread.map((l) => [l.kind, l.body, l.authorName])).toEqual([
    ['purpose', 'business', 'owner'],
    ['comment', 'client visit', 'owner'],
    ['comment', 'fuel stop', 'owner'],
  ]);
  const listed = (await (await get(asViewer, '/v1/vehicles/v1/trips?day=2026-05-04')).json()) as {
    trips: { note: string | null }[];
  };
  expect(listed.trips[0]?.note).toBe('fuel stop');
  expect(thread.events.map((e) => e.id)).toEqual(['in-1', 'in-2']);

  const card = (await (await get(asViewer, '/v1/events/in-2')).json()) as Detail;
  expect(card.trip?.purpose).toBe('business');

  const actions = (
    await db
      .select({ action: audit.action })
      .from(audit)
      .where(eq(audit.target, `v1@${BEGIN}`))
  ).map((r) => r.action);
  expect(actions).toContain('trip.note');
  expect(actions).toContain('trip.comment');
});

it('refuses a trip note from a viewer, without words, or on a trip that is not there', async () => {
  const path = '/v1/vehicles/v1/trips/comments';
  expect((await post(asViewer, path, { begin: BEGIN, body: 'hi' })).status).toBe(403);
  expect((await post(asOwner, path, { begin: BEGIN, body: '  ' })).status).toBe(400);
  expect((await post(asOwner, path, { begin: 'soon', body: 'hi' })).status).toBe(400);
  expect((await post(asOwner, path, { begin: END, body: 'hi' })).status).toBe(404);
  expect((await get(asViewer, '/v1/vehicles/v1/trips/thread?begin=soon')).status).toBe(400);
  expect((await get(asViewer, `/v1/vehicles/v2/trips/thread?begin=${BEGIN}`)).status).toBe(404);
});

it('writes one purpose line when the same purpose is set twice at once', async () => {
  const begin = '2026-05-05T08:00:00.000Z';
  await db.insert(interval).values({
    id: 'trip-race',
    vehicleId: 'v1',
    type: 'trip',
    begin: new Date(begin),
    end: new Date('2026-05-05T09:00:00.000Z'),
    metrics: {},
  });
  const set = { begin, purpose: 'private' };
  await Promise.all([
    post(asOwner, '/v1/vehicles/v1/trips/purpose', set),
    post(asOwner, '/v1/vehicles/v1/trips/purpose', set),
  ]);
  const { thread } = (await (
    await get(asViewer, `/v1/vehicles/v1/trips/thread?begin=${begin}`)
  ).json()) as { thread: Line[] };
  expect(thread.filter((l) => l.kind === 'purpose')).toHaveLength(1);
});
