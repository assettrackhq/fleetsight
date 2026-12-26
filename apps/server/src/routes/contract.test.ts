// Holds the reviewer's loop to @routly/contract, status by status, named in the test: it
// is where a change to the board is checked against its description by hand. Every other route is
// held to the contract too, by the drift check in `routes/drift.ts`, which the whole suite runs
// under; what this file adds is a refusal exercised on purpose rather than when a test happens to.

import {
  boardCounts,
  bytes,
  comment,
  commentList,
  eventCard,
  eventDetails,
  eventPage,
  me as meAnswer,
  okAnswer,
  ROUTES,
  type Route,
  unitCommands,
} from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { event, eventComment, media, unitCommand, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: await hashPassword(PASSWORD),
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

const viewer: User = {
  ...owner,
  id: 'u-viewer',
  email: 'viewer@example.com',
  name: 'Vic Viewer',
  role: 'viewer',
};

const EVENT = 'ev-1';
/// Inside the board's default window, whatever day the suite runs on: the list filters by time,
/// so a fixed date would make this test pass until it quietly stopped covering the list at all.
const OCCURRED = new Date(Date.now() - 60_000);

await db.insert(user).values([owner, viewer]);
await db
  .insert(vehicle)
  .values({ id: 'veh-1', ident: 'cam-1', name: 'Van Alpha', plate: 'ABC-123' });
await db.insert(unitCommand).values({
  id: 'command-note-contract',
  vehicleId: 'veh-1',
  name: 'device.message',
  properties: { text: 'Role-checked dispatch note', driverId: 'driver-contract' },
  createdAt: new Date(0),
  expiresAt: new Date('2038-01-01T00:00:00.000Z'),
});
await db.insert(event).values({
  id: EVENT,
  key: 'key-ev-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  type: 'harsh_brake',
  severity: 2,
  confidence: 0.8,
  lat: 52.23,
  lon: 21.01,
  speedKmh: 61.5,
  channel: 1,
  alarmNo: '12',
  source: 'gateway',
  occurredAt: OCCURRED,
  receivedAt: new Date(OCCURRED.getTime() + 30_000),
});
await db.insert(media).values({
  id: 'clip-1',
  key: 'media/clip-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  eventId: EVENT,
  kind: 'clip',
  status: 'ready',
  channel: 1,
  startedAt: OCCURRED,
  durationMs: 12_000,
  sizeBytes: 2_048,
  storageKey: 'clip-1.mp4',
  contentType: 'video/mp4',
  fileName: 'clip-1.mp4',
});
await db.insert(eventComment).values({
  id: 'c-1',
  eventId: EVENT,
  authorId: owner.id,
  authorName: owner.name,
  body: 'looked at the clip',
});

const app = buildApp(deps());

function routeOf(method: Route['method'], path: string): Route {
  const found = ROUTES.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`${method} ${path} is not in the contract's route table`);
  return found;
}

/// Parses the answer through the schema the table names for that status, so a check cannot
/// accidentally validate against the wrong shape.
async function check(method: Route['method'], path: string, status: number, res: Response) {
  const route = routeOf(method, path);
  expect(res.status, `${method} ${path}`).toBe(status);

  const schema = route.answers[status];
  if (!schema)
    throw new Error(`${method} ${path} answers ${status}, which the table does not name`);

  const body = await res.json();
  const parsed = schema.safeParse(body);
  expect(
    parsed.success ? null : { status, drift: parsed.error.issues, body },
    `${method} ${path} -> ${status}`,
  ).toBeNull();

  return body;
}

async function signIn(who: User): Promise<string> {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: who.email, password: PASSWORD }),
  });
  const body = await check('post', '/v1/auth/sign-in', 200, res);
  expect(meAnswer.parse(body).id).toBe(who.id);
  const cookie = res.headers.get('set-cookie');
  if (!cookie) throw new Error('sign-in set no cookie');
  return cookie.split(';')[0] as string;
}

const session = await signIn(owner);
const asViewer = await signIn(viewer);

const get = (path: string, cookie = session) => app.request(path, { headers: { cookie } });

const post = (path: string, body: unknown, cookie = session) =>
  app.request(path, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

it('refuses a wrong password in the shape the contract names', async () => {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: 'wrong' }),
  });
  await check('post', '/v1/auth/sign-in', 401, res);
});

it('answers who is signed in, and refuses a caller who is not', async () => {
  await check('get', '/v1/auth/me', 200, await get('/v1/auth/me'));
  await check('get', '/v1/auth/me', 401, await app.request('/v1/auth/me'));
});

it('closes a session', async () => {
  const token = await signIn(owner);
  const res = await app.request('/v1/auth/sign-out', {
    method: 'POST',
    headers: { cookie: token },
  });
  expect(okAnswer.parse(await check('post', '/v1/auth/sign-out', 200, res)).ok).toBe(true);
});

it('presents driver-message notes by role in command history', async () => {
  const path = '/v1/vehicles/{vehicleId}/commands';
  const asReporter = unitCommands.parse(
    await check('get', path, 200, await get('/v1/vehicles/veh-1/commands')),
  );
  const asReader = unitCommands.parse(
    await check('get', path, 200, await get('/v1/vehicles/veh-1/commands', asViewer)),
  );
  for (const list of ['commands', 'waiting'] as const) {
    const noteOf = (body: typeof asReporter) =>
      (body[list] as Array<{ id: string; properties: Record<string, unknown> }>).find(
        (one) => one.id === 'command-note-contract',
      )?.properties;
    expect(noteOf(asReporter), list).toEqual({ text: 'Role-checked dispatch note' });
    expect(noteOf(asReader), list).toEqual({});
  }
});

it('answers a page of cards and the column counts', async () => {
  const page = await check('get', '/v1/events', 200, await get('/v1/events?pageSize=10'));
  expect(eventPage.parse(page).events.length).toBe(1);

  const counts = await check('get', '/v1/events/counts', 200, await get('/v1/events/counts'));
  expect(boardCounts.parse(counts).new).toBe(1);

  await check('get', '/v1/events', 401, await app.request('/v1/events'));
  await check('get', '/v1/events/counts', 401, await app.request('/v1/events/counts'));
});

it('answers one card with its clips and its thread', async () => {
  const body = await check('get', '/v1/events/{id}', 200, await get(`/v1/events/${EVENT}`));
  const detail = eventDetails.parse(body);
  expect(detail.media.length).toBe(1);
  expect(detail.thread.length).toBe(1);

  await check('get', '/v1/events/{id}', 404, await get('/v1/events/nope'));
  await check('get', '/v1/events/{id}', 401, await app.request(`/v1/events/${EVENT}`));
});

it("answers a card's thread", async () => {
  const body = await check(
    'get',
    '/v1/events/{id}/comments',
    200,
    await get(`/v1/events/${EVENT}/comments`),
  );
  expect(commentList.parse(body).comments.length).toBe(1);

  await check('get', '/v1/events/{id}/comments', 404, await get('/v1/events/nope/comments'));
  await check(
    'get',
    '/v1/events/{id}/comments',
    401,
    await app.request(`/v1/events/${EVENT}/comments`),
  );
});

it('moves a card and refuses the moves it cannot make', async () => {
  const path = '/v1/events/{id}/review';
  const body = await check(
    'post',
    path,
    200,
    await post(`/v1/events/${EVENT}/review`, { status: 'in_review', assigneeId: owner.id }),
  );
  const card = eventCard.parse(body);
  expect(card.event.reviewStatus).toBe('in_review');
  expect(card.event.reviewAt).not.toBeNull();

  await check('post', path, 400, await post(`/v1/events/${EVENT}/review`, {}));
  await check('post', path, 404, await post('/v1/events/nope/review', { status: 'done' }));
  await check(
    'post',
    path,
    403,
    await post(`/v1/events/${EVENT}/review`, { status: 'done' }, asViewer),
  );
  await check(
    'post',
    path,
    401,
    await app.request(`/v1/events/${EVENT}/review`, { method: 'POST' }),
  );
});

it('takes a comment', async () => {
  const path = '/v1/events/{id}/comments';
  const body = await check(
    'post',
    path,
    201,
    await post(`/v1/events/${EVENT}/comments`, { body: 'checked the footage' }),
  );
  expect(comment.parse(body).kind).toBe('comment');

  await check('post', path, 400, await post(`/v1/events/${EVENT}/comments`, {}));
  await check('post', path, 404, await post('/v1/events/nope/comments', { body: 'x' }));
  await check(
    'post',
    path,
    403,
    await post(`/v1/events/${EVENT}/comments`, { body: 'x' }, asViewer),
  );
  await check(
    'post',
    path,
    401,
    await app.request(`/v1/events/${EVENT}/comments`, { method: 'POST' }),
  );
});

/// Every refusal carries `error`, so a client can read it without asking which route it came from.
/// A route may add a code of its own beside it — `fault` on the live commands — but never instead
/// of it. `bytes` is the one alternative, and it is not another shape: it is no body at all.
it('names every error the same way', () => {
  for (const route of ROUTES)
    for (const [status, schema] of Object.entries(route.answers)) {
      if (Number(status) < 400 || schema === bytes) continue;
      expect(schema.safeParse({ error: 'no' }).success).toBe(true);
      expect(schema.safeParse({}).success).toBe(false);
    }
});

it('serves its own description without a session', async () => {
  const res = await app.request('/v1/openapi.json');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/json');
  const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
  expect(doc.openapi).toBe('3.1.0');
  expect(Object.keys(doc.paths).length).toBe(new Set(ROUTES.map((r) => r.path)).size);
});
