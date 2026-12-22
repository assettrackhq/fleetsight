import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { unitViewsRoute } = await import('./unitViews.js');
const { Hono } = await import('hono');

const person = (role: User['role']): User => ({
  id: `u-${role}`,
  email: `${role}@example.com`,
  name: role,
  role,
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
});

const as = (role: User['role']) => {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', person(role));
    await next();
  });
  app.route('/', unitViewsRoute);
  return app;
};
const put = (role: User['role'], body: unknown) =>
  as(role).request('/', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const card = {
  key: 'now',
  w: 6,
  h: 2,
  config: { data: 'status', show: 'tiles', fields: [], only: {} },
};

it('has no views until somebody sets them up', async () => {
  expect(await (await as('viewer').request('/')).json()).toEqual({ views: [] });
});

it('keeps the views whole and in order, and every role reads them', async () => {
  const views = [
    { id: 'a', name: ' Driving ', cards: [card] },
    { id: 'b', name: 'Video', cards: [] },
  ];
  expect((await put('owner', { views })).status).toBe(200);
  const read = (await (await as('viewer').request('/')).json()) as { views: { name: string }[] };
  expect(read.views.map((v) => v.name)).toEqual(['Driving', 'Video']);
});

it('refuses a view without a name, and a role that may not write settings', async () => {
  expect((await put('owner', { views: [{ id: 'a', name: ' ', cards: [] }] })).status).toBe(400);
  expect((await put('viewer', { views: [] })).status).toBe(403);
});

it("keeps a card's place, and reads a card stored before places without one", async () => {
  const placed = { ...card, key: 'map', x: 6, y: 4 };
  expect(
    (await put('owner', { views: [{ id: 'a', name: 'A', cards: [card, placed] }] })).status,
  ).toBe(200);
  const read = (await (await as('viewer').request('/')).json()) as { views: { cards: object[] }[] };
  expect(read.views[0]?.cards).toEqual([card, placed]);
  expect(
    (await put('owner', { views: [{ id: 'a', name: 'A', cards: [{ ...card, x: -1 }] }] })).status,
  ).toBe(400);
});
