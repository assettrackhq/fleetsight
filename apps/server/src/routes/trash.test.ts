// Pins the trash routes to the contract and to each kind's action: list, restore, drop.

import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { layout, user } = await import('../db/schema.js');
const { Hono } = await import('hono');
const { trash } = await import('./trash.js');
const { putInTrash, registerTrashKind } = await import('../domain/trash/index.js');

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
  ...owner,
  id: 'u-viewer',
  email: 'viewer@example.com',
  name: 'Vic Viewer',
  role: 'viewer',
};

await db.insert(user).values([owner, viewer]);

registerTrashKind({
  kind: 'layout',
  table: 'layout',
  action: 'settings.write',
  label: (row) => String(row.name),
});

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', who);
    await next();
  });
  app.route('/', trash);
  return app;
}

const asOwner = appFor(owner);
const asViewer = appFor(viewer);
const by = { id: owner.id, name: owner.name };

async function aLayout(id: string, name: string) {
  await db.insert(layout).values({ id, userId: owner.id, name, tiles: [] });
}

type Item = {
  id: string;
  kind: string;
  recordId: string;
  label: string;
  deletedAt: string;
  purgeAfter: string;
};

it('lists to the owner, hides from a viewer, and lets the owner restore', async () => {
  await aLayout('l-list', 'Listed Wall');
  const made = await putInTrash('layout', 'l-list', by);
  expect(made).not.toBeNull();

  const listed = await asOwner.request('/');
  expect(listed.status).toBe(200);
  const { items } = (await listed.json()) as { items: Item[] };
  const found = items.find((item) => item.id === made!.id);
  expect(found).toEqual({
    id: made!.id,
    kind: 'layout',
    recordId: 'l-list',
    label: 'Listed Wall',
    deletedBy: owner.id,
    deletedByName: owner.name,
    deletedAt: made!.deletedAt.toISOString(),
    purgeAfter: made!.purgeAfter.toISOString(),
  });

  const hidden = await asViewer.request('/');
  expect(hidden.status).toBe(200);
  expect(
    ((await hidden.json()) as { items: Item[] }).items.some((one) => one.id === made!.id),
  ).toBe(false);

  const refused = await asViewer.request(`/${made!.id}/restore`, { method: 'POST' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: 'not allowed: settings.write' });

  const restored = await asOwner.request(`/${made!.id}/restore`, { method: 'POST' });
  expect(restored.status).toBe(200);
  expect(((await restored.json()) as Item).recordId).toBe('l-list');
  expect(await db.select().from(layout).where(eq(layout.id, 'l-list'))).toHaveLength(1);
});

it('refuses a restore whose place is taken and keeps the item in the trash', async () => {
  await aLayout('l-conflict', 'Conflict Wall');
  const made = await putInTrash('layout', 'l-conflict', by);
  await aLayout('l-other', 'Conflict Wall');

  const refused = await asOwner.request(`/${made!.id}/restore`, { method: 'POST' });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({
    error: 'something now holds its place',
    conflict: 'layout_user',
  });

  const listed = await asOwner.request('/');
  const { items } = (await listed.json()) as { items: Item[] };
  expect(items.some((item) => item.id === made!.id)).toBe(true);

  const dropped = await asOwner.request(`/${made!.id}`, { method: 'DELETE' });
  expect(dropped.status).toBe(200);
  expect(await dropped.json()).toEqual({ ok: true });
});

it('drops for good only for users.write, and answers 404 for an unknown id', async () => {
  await aLayout('l-drop', 'Drop Wall');
  const made = await putInTrash('layout', 'l-drop', by);

  const refused = await asViewer.request(`/${made!.id}`, { method: 'DELETE' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: 'not allowed: users.write' });

  const dropped = await asOwner.request(`/${made!.id}`, { method: 'DELETE' });
  expect(dropped.status).toBe(200);
  expect(await dropped.json()).toEqual({ ok: true });

  const listed = await asOwner.request('/');
  expect(((await listed.json()) as { items: Item[] }).items).toEqual([]);

  const missingRestore = await asOwner.request('/nope/restore', { method: 'POST' });
  expect(missingRestore.status).toBe(404);
  expect(await missingRestore.json()).toEqual({ error: 'no such item' });

  const missingDrop = await asOwner.request('/nope', { method: 'DELETE' });
  expect(missingDrop.status).toBe(404);
  expect(await missingDrop.json()).toEqual({ error: 'no such item' });
});
