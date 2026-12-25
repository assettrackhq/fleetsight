// Pins the trash routes to the contract and to each kind's action: list, restore, drop.

import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { and, eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { layout, trash: trashRows, user } = await import('../db/schema.js');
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
const operator: User = {
  ...owner,
  id: 'u-operator',
  email: 'operator@example.com',
  name: 'Owen Operator',
  role: 'operator',
};

await db.insert(user).values([owner, viewer, operator]);

registerTrashKind({
  kind: 'layout',
  table: 'layout',
  action: 'settings.write',
  label: (row) => String(row.name),
});
registerTrashKind({
  kind: 'shared',
  table: 'layout',
  action: 'drivers.read',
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
const asOperator = appFor(operator);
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
type Page = { items: Item[]; total: number; page: number; pageSize: number };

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

it('pages the list and counts only the kinds the caller may see', async () => {
  await db.delete(trashRows);
  let tick = Date.parse('2026-12-01T00:00:00.000Z');
  const putAt = async (kind: string, id: string, name: string) => {
    await aLayout(id, name);
    await putInTrash(kind, id, by);
    await db
      .update(trashRows)
      .set({ deletedAt: new Date(tick) })
      .where(and(eq(trashRows.kind, kind), eq(trashRows.recordId, id)));
    tick += 1000;
  };
  await putAt('layout', 'l-page-0', 'Page Wall 0');
  await putAt('layout', 'l-page-1', 'Page Wall 1');
  await putAt('shared', 's-page-0', 'Shared Wall 0');
  await putAt('layout', 'l-page-2', 'Page Wall 2');
  await putAt('shared', 's-page-1', 'Shared Wall 1');

  const second = await asOwner.request('/?page=2&pageSize=2');
  expect(second.status).toBe(200);
  const page2 = (await second.json()) as Page;
  expect(page2.total).toBe(5);
  expect(page2.page).toBe(2);
  expect(page2.pageSize).toBe(2);
  expect(page2.items.map((one) => one.label)).toEqual(['Shared Wall 0', 'Page Wall 1']);

  const searched = await asOwner.request('/?q=page+wall');
  const found = (await searched.json()) as Page;
  expect(found.total).toBe(3);
  expect(found.items.map((one) => one.label)).toEqual([
    'Page Wall 2',
    'Page Wall 1',
    'Page Wall 0',
  ]);

  const seenByOperator = (await (await asOperator.request('/?page=1&pageSize=2')).json()) as Page;
  expect(seenByOperator.total).toBe(2);
  expect(seenByOperator.items.map((one) => [one.kind, one.label])).toEqual([
    ['shared', 'Shared Wall 1'],
    ['shared', 'Shared Wall 0'],
  ]);
  const operatorEnd = (await (await asOperator.request('/?page=2&pageSize=2')).json()) as Page;
  expect(operatorEnd.total).toBe(2);
  expect(operatorEnd.items).toEqual([]);

  const seenByViewer = (await (await asViewer.request('/?page=1')).json()) as Page;
  expect(seenByViewer.total).toBe(0);
  expect(seenByViewer.items).toEqual([]);
});
