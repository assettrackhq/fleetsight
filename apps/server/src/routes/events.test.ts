// Pins the events route to the console's card board: the filtered page, the five column
// counts, one card with its thread, and the two writes that move a card.

import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { event, eventComment, media, user, vehicle } = await import('../db/schema.js');
const { events } = await import('./events.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

const viewer: User = {
  id: 'u-viewer',
  email: 'viewer@example.com',
  name: 'Vic Viewer',
  role: 'viewer',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

/// Written as, then removed: the only way to prove the thread keeps a name of its own.
const leaver: User = {
  ...viewer,
  id: 'u-leaver',
  email: 'leaver@example.com',
  name: 'Lev Leaver',
  role: 'operator',
};

await db.insert(user).values([owner, viewer, leaver]);
await db.insert(vehicle).values([
  { id: 'veh-1', ident: 'cam-1', name: 'Van Alpha', plate: 'ABC-123' },
  { id: 'veh-2', ident: 'cam-2', name: 'Truck Beta', plate: 'XYZ-987' },
]);

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', who);
    await next();
  });
  app.route('/', events);
  return app;
}

const app = appFor(owner);
const readOnly = appFor(viewer);
const asLeaver = appFor(leaver);

type CardBody = {
  event: {
    id: string;
    type: string;
    severity: number;
    reviewStatus: string;
    reviewAt: string | null;
    assigneeId: string | null;
    outcome: string | null;
    address: string | null;
    comments: number;
  };
  vehicleName: string | null;
  vehiclePlate: string | null;
  clipId: string | null;
};
type PageBody = { events: CardBody[]; total: number; page: number; pageSize: number };
type CountsBody = {
  new: number;
  in_review: number;
  action_needed: number;
  done: number;
  mine: number;
};
type CommentBody = {
  id: string;
  eventId: string;
  authorId: string;
  authorName: string;
  body: string;
  at: string;
};
type DetailBody = CardBody & { media: Array<{ id: string }>; thread: CommentBody[] };

let made = 0;

async function addCard(patch: Partial<typeof event.$inferInsert> = {}): Promise<string> {
  made += 1;
  const id = `ev-${made}`;
  await db.insert(event).values({
    id,
    key: `key-${id}`,
    ident: 'cam-1',
    vehicleId: 'veh-1',
    type: 'harsh_brake',
    severity: 2,
    occurredAt: new Date('2026-11-24T10:00:00.000Z'),
    receivedAt: new Date('2026-11-24T10:00:00.000Z'),
    ...patch,
  });
  return id;
}

function at(day: string, hour: number): Date {
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00.000Z`);
}

async function page(query: string): Promise<PageBody> {
  const res = await app.request(`/?${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as PageBody;
}

async function counts(query: string): Promise<CountsBody> {
  const res = await app.request(`/counts?${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as CountsBody;
}

async function post(path: string, body: unknown, target = app) {
  return target.request(`/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function stored(id: string) {
  return (await db.select().from(event)).find((row) => row.id === id)!;
}

it('window takes a bare day as that whole UTC day', async () => {
  const before = await addCard({ occurredAt: new Date('2026-11-23T23:59:59.999Z') });
  const start = await addCard({ occurredAt: new Date('2026-11-24T00:00:00.000Z') });
  const midday = await addCard({ occurredAt: new Date('2026-11-24T12:00:00.000Z') });
  const end = await addCard({ occurredAt: new Date('2026-11-24T23:59:59.999Z') });
  const after = await addCard({ occurredAt: new Date('2026-11-25T00:00:00.000Z') });

  const body = await page('from=2026-11-24&to=2026-11-24');
  const ids = body.events.map((row) => row.event.id);
  expect(ids).toEqual([end, midday, start]);
  expect(ids).not.toContain(before);
  expect(ids).not.toContain(after);
  expect(body.total).toBe(3);
});

it('still takes epoch milliseconds for from and to', async () => {
  const from = Date.UTC(2026, 10, 21);
  const to = Date.UTC(2026, 10, 21, 23, 59, 59, 999);
  const inside = await addCard({ occurredAt: new Date(Date.UTC(2026, 10, 21, 9)) });
  const outside = await addCard({ occurredAt: new Date(Date.UTC(2026, 10, 22, 9)) });

  const ids = (await page(`from=${from}&to=${to}`)).events.map((row) => row.event.id);
  expect(ids).toContain(inside);
  expect(ids).not.toContain(outside);
});

it('pages the review column newest first, one-based', async () => {
  const day = '2026-11-20';
  const oldest = await addCard({ occurredAt: at(day, 8), reviewStatus: 'in_review' });
  const middle = await addCard({ occurredAt: at(day, 9), reviewStatus: 'in_review' });
  const newest = await addCard({ occurredAt: at(day, 10), reviewStatus: 'in_review' });
  const other = await addCard({ occurredAt: at(day, 11), reviewStatus: 'new' });

  const first = await page(`from=${day}&to=${day}&review=in_review&pageSize=2&page=1`);
  expect(first.total).toBe(3);
  expect(first.page).toBe(1);
  expect(first.pageSize).toBe(2);
  expect(first.events.map((row) => row.event.id)).toEqual([newest, middle]);

  const second = await page(`from=${day}&to=${day}&review=in_review&pageSize=2&page=2`);
  expect(second.events.map((row) => row.event.id)).toEqual([oldest]);
  expect(second.events.some((row) => row.event.id === other)).toBe(false);

  const clamped = await page(`from=${day}&to=${day}&review=in_review&pageSize=2&page=0`);
  expect(clamped.page).toBe(1);
  expect(clamped.events.map((row) => row.event.id)).toEqual([newest, middle]);

  const tiny = await page(`from=${day}&to=${day}&review=in_review&pageSize=0`);
  expect(tiny.pageSize).toBe(1);
});

it('defaults to 50 a page and 200 is the cap', async () => {
  const day = '2026-11-20';
  expect((await page(`from=${day}&to=${day}`)).pageSize).toBe(50);
  expect((await page(`from=${day}&to=${day}&pageSize=5000`)).pageSize).toBe(200);
});

it('filters by type, severity floor, unit, assignee and case-insensitive text', async () => {
  const day = '2026-11-19';
  const braking = await addCard({
    occurredAt: at(day, 8),
    type: 'harsh_brake',
    severity: 3,
    vehicleId: 'veh-1',
    assigneeId: 'u-owner',
  });
  const speeding = await addCard({
    occurredAt: at(day, 9),
    type: 'overspeed',
    severity: 1,
    vehicleId: 'veh-2',
  });
  const lightBrake = await addCard({
    occurredAt: at(day, 10),
    type: 'harsh_brake',
    severity: 1,
    vehicleId: 'veh-1',
  });
  const ids = async (query: string) =>
    (await page(`from=${day}&to=${day}&${query}`)).events.map((row) => row.event.id);

  expect(await ids('type=overspeed')).toEqual([speeding]);
  expect(await ids('severity=2')).toEqual([braking]);
  expect(await ids('unit=veh-2')).toEqual([speeding]);
  // `units` is a list, comma-separated or repeated, and narrows beside `unit` rather than instead.
  expect(await ids('units=veh-2')).toEqual([speeding]);
  expect((await ids('units=veh-1,veh-2')).sort()).toEqual([braking, speeding, lightBrake].sort());
  expect((await ids('units=veh-1&units=veh-2')).sort()).toEqual(
    [braking, speeding, lightBrake].sort(),
  );
  expect(await ids('units=veh-1,%20,veh-1&type=overspeed')).toEqual([]);
  expect(await ids('unit=veh-2&units=veh-1')).toEqual([]);
  expect(await ids('assignee=u-owner')).toEqual([braking]);
  // `q` reaches the type, the vehicle's name and its plate, whatever the case.
  expect(await ids('q=HARSH')).toEqual([lightBrake, braking]);
  expect(await ids('q=van%20alpha')).toEqual([lightBrake, braking]);
  expect(await ids('q=xyz-987')).toEqual([speeding]);
});

it('keeps records off the board: no list, no count, no detail, no writes', async () => {
  const day = '2026-11-18';
  const record = await addCard({ occurredAt: at(day, 9), onBoard: false });

  expect((await page(`from=${day}&to=${day}`)).events).toEqual([]);
  expect(await counts(`from=${day}&to=${day}`)).toEqual({
    new: 0,
    in_review: 0,
    action_needed: 0,
    done: 0,
    mine: 0,
  });

  const res = await app.request(`/${record}`);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'no such event' });

  /// The writes and the thread too, not only the three read surfaces: a record is kept, never
  /// worked, so nobody may comment on it or move it through the columns by its id.
  expect((await app.request(`/${record}/comments`)).status).toBe(404);
  expect((await post(`${record}/comments`, { body: 'hello' })).status).toBe(404);
  expect((await post(`${record}/review`, { status: 'in_review' })).status).toBe(404);

  const stored = (await db.select().from(event).where(eq(event.id, record)))[0];
  expect(stored?.reviewStatus).toBe('new');
  expect(await db.select().from(eventComment).where(eq(eventComment.eventId, record))).toEqual([]);
});

it('a review patch writes only the keys it carries', async () => {
  const day = '2026-11-16';
  const id = await addCard({
    occurredAt: at(day, 9),
    reviewStatus: 'in_review',
    assigneeId: 'u-owner',
    outcome: 'called the depot',
  });

  const res = await post(`${id}/review`, { outcome: 'spoke to the driver' });
  expect(res.status).toBe(200);
  const body = (await res.json()) as CardBody;
  expect(body.event.outcome).toBe('spoke to the driver');
  expect(body.event.reviewStatus).toBe('in_review');
  expect(body.event.assigneeId).toBe('u-owner');

  const after = await stored(id);
  expect(after.outcome).toBe('spoke to the driver');
  expect(after.reviewStatus).toBe('in_review');
  expect(after.assigneeId).toBe('u-owner');
  expect(after.reviewAt).toBeNull();

  expect((await post(`${id}/review`, { status: 'action_needed' })).status).toBe(200);
  const moved = await stored(id);
  expect(moved.reviewStatus).toBe('action_needed');
  expect(moved.reviewAt).not.toBeNull();
  expect(moved.outcome).toBe('spoke to the driver');
  expect(moved.assigneeId).toBe('u-owner');

  expect((await post(`${id}/review`, { status: 'new' })).status).toBe(200);
  expect((await stored(id)).reviewAt).toBeNull();

  expect((await post(`${id}/review`, { assigneeId: null })).status).toBe(200);
  expect((await stored(id)).assigneeId).toBeNull();
  expect((await stored(id)).reviewStatus).toBe('new');
  // Each move is in the thread, in order, and none of them counts as a comment.
  const thread = (await (await app.request(`/${id}/comments`)).json()) as {
    comments: (CommentBody & { kind: string })[];
  };
  expect(thread.comments.map((it) => [it.kind, it.body])).toEqual([
    ['outcome', 'spoke to the driver'],
    ['status', 'action_needed'],
    ['status', 'new'],
    ['assignee', ''],
  ]);
  const row = (await page(`from=${day}&to=${day}`)).events.find((it) => it.event.id === id)!;
  expect(row.event.comments).toBe(0);
});

it('rejects a review body that breaks its rules', async () => {
  const id = await addCard({ occurredAt: at('2026-11-13', 9) });

  expect((await post(`${id}/review`, { status: 'later' })).status).toBe(400);
  expect((await post(`${id}/review`, { assigneeId: 'u-ghost' })).status).toBe(400);
  expect((await post(`${id}/review`, {})).status).toBe(400);
  expect((await post('ev-missing/review', { status: 'done' })).status).toBe(404);
  expect((await post(`${id}/review`, { status: 'done' }, readOnly)).status).toBe(403);
});

it('a card carries its comment count and its newest ready clip', async () => {
  const day = '2026-11-14';
  const id = await addCard({ occurredAt: at(day, 9) });
  await db.insert(eventComment).values([
    {
      id: 'c-old',
      eventId: id,
      authorId: 'u-owner',
      authorName: 'Olga Owner',
      body: 'first',
      at: at(day, 9),
    },
    {
      id: 'c-new',
      eventId: id,
      authorId: 'u-owner',
      authorName: 'Olga Owner',
      body: 'second',
      at: at(day, 10),
    },
  ]);
  await db.insert(media).values([
    {
      id: 'clip-old',
      key: 'media/clip-old',
      ident: 'cam-1',
      eventId: id,
      kind: 'clip',
      status: 'ready',
      startedAt: at(day, 8),
      storageKey: 'clip-old.mp4',
    },
    {
      id: 'clip-new',
      key: 'media/clip-new',
      ident: 'cam-1',
      eventId: id,
      kind: 'clip',
      status: 'ready',
      startedAt: at(day, 9),
      storageKey: 'clip-new.mp4',
    },
    {
      id: 'clip-pending',
      key: 'media/clip-pending',
      ident: 'cam-1',
      eventId: id,
      kind: 'clip',
      status: 'pending',
      startedAt: at(day, 10),
      storageKey: 'clip-pending.mp4',
    },
    {
      id: 'photo-1',
      key: 'media/photo-1',
      ident: 'cam-1',
      eventId: id,
      kind: 'photo',
      status: 'ready',
      startedAt: at(day, 11),
      storageKey: 'photo-1.jpg',
    },
  ]);

  const row = (await page(`from=${day}&to=${day}`)).events.find((it) => it.event.id === id)!;
  expect(row.event.comments).toBe(2);
  expect(row.event.address).toBeNull();
  expect(row.clipId).toBe('clip-new');
  expect(row.vehicleName).toBe('Van Alpha');
  expect(row.vehiclePlate).toBe('ABC-123');

  const detail = (await (await app.request(`/${id}`)).json()) as DetailBody;
  expect(detail.event.comments).toBe(2);
  expect(detail.clipId).toBe('clip-new');
  expect(detail.media.map((it) => it.id).sort()).toEqual([
    'clip-new',
    'clip-old',
    'clip-pending',
    'photo-1',
  ]);
  expect(detail.thread.map((it) => it.id)).toEqual(['c-old', 'c-new']);
});

it('counts the five columns, with mine leaving done out', async () => {
  const day = '2026-11-17';
  await addCard({ occurredAt: at(day, 8), reviewStatus: 'new', assigneeId: 'u-owner' });
  await addCard({ occurredAt: at(day, 9), reviewStatus: 'in_review', assigneeId: 'u-owner' });
  await addCard({ occurredAt: at(day, 10), reviewStatus: 'in_review' });
  await addCard({ occurredAt: at(day, 11), reviewStatus: 'action_needed', assigneeId: 'u-owner' });
  await addCard({ occurredAt: at(day, 12), reviewStatus: 'done', assigneeId: 'u-owner' });

  expect(await counts(`from=${day}&to=${day}`)).toEqual({
    new: 1,
    in_review: 2,
    action_needed: 1,
    done: 1,
    mine: 3,
  });

  // The counts answer the screen's filters, but `review` and `assignee` are the two they ignore.
  expect(await counts(`from=${day}&to=${day}&review=done&assignee=u-viewer`)).toEqual({
    new: 1,
    in_review: 2,
    action_needed: 1,
    done: 1,
    mine: 3,
  });
  expect(await counts(`from=${day}&to=${day}&unit=veh-2`)).toEqual({
    new: 0,
    in_review: 0,
    action_needed: 0,
    done: 0,
    mine: 0,
  });
  expect(await counts(`from=${day}&to=${day}&units=veh-2&units=nope`)).toEqual({
    new: 0,
    in_review: 0,
    action_needed: 0,
    done: 0,
    mine: 0,
  });
});

it('writes a comment with the author copied in, and reads the thread oldest first', async () => {
  const day = '2026-11-15';
  const id = await addCard({ occurredAt: at(day, 9) });

  const res = await post(`${id}/comments`, { body: '  spoke to the driver  ' });
  expect(res.status).toBe(201);
  const written = (await res.json()) as CommentBody;
  expect(written.eventId).toBe(id);
  expect(written.authorId).toBe('u-owner');
  expect(written.authorName).toBe('Olga Owner');
  expect(written.body).toBe('spoke to the driver');
  expect(written.id).not.toBe('');

  const thread = (await (await app.request(`/${id}/comments`)).json()) as {
    comments: CommentBody[];
  };
  expect(thread.comments.map((it) => it.id)).toEqual([written.id]);

  const row = (await page(`from=${day}&to=${day}`)).events.find((it) => it.event.id === id)!;
  expect(row.event.comments).toBe(1);

  /// The failure this guards: a thread rewritten to join `user` reads back with a blank name for
  /// everybody who has since left, and the card loses who said what.
  expect((await post(`${id}/comments`, { body: 'left a note' }, asLeaver)).status).toBe(201);
  await db.delete(user).where(eq(user.id, 'u-leaver'));

  const after = (await (await app.request(`/${id}/comments`)).json()) as {
    comments: CommentBody[];
  };
  expect(after.comments.length).toBe(2);
  // Not by position: two comments written in the same millisecond are ordered by their random id.
  expect(
    after.comments.some((it) => it.authorId === 'u-leaver' && it.authorName === 'Lev Leaver'),
  ).toBe(true);
});

it('refuses a blank comment and a comment on a missing card', async () => {
  const id = await addCard({ occurredAt: at('2026-11-12', 9) });

  expect((await post(`${id}/comments`, { body: '   ' })).status).toBe(400);
  expect((await post(`${id}/comments`, {})).status).toBe(400);
  expect((await post('ev-missing/comments', { body: 'hello' })).status).toBe(404);
  expect((await post(`${id}/comments`, { body: 'hello' }, readOnly)).status).toBe(403);

  const res = await app.request('/ev-missing/comments');
  expect(res.status).toBe(404);
});

it('finds a card by the street its event happened on, once the geocoder has named the spot', async () => {
  const { place } = await import('../db/schema.js');
  const day = '2026-11-21';
  const there = await addCard({ occurredAt: at(day, 9), lat: 52.27151, lon: 20.98012 });
  await addCard({ occurredAt: at(day, 10), lat: 52.2, lon: 21.0 });
  await db.insert(place).values({ key: '52.2715,20.9801', address: 'Drohicka 4, Warszawa' });

  const ids = async (query: string) =>
    (await page(`from=${day}&to=${day}&${query}`)).events.map((row) => row.event.id);
  expect(await ids('q=drohicka')).toEqual([there]);
  expect(await ids('q=marszalkowska')).toEqual([]);
});
