import type { DeletedUnitView, UnitView, UnitViews } from '@routly/contract';
import { desc, eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { audit, setting } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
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
  signInVersion: 1,
  appearance: null,
  measurement: null,
  notifying: null,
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
const readAll = async (): Promise<UnitViews> =>
  (await (await as('viewer').request('/')).json()) as UnitViews;
const read = async (): Promise<UnitView[]> => (await readAll()).views;
const readDeleted = async (): Promise<DeletedUnitView[]> => (await readAll()).deleted;

beforeEach(async () => {
  await db.delete(setting).where(eq(setting.key, 'unitViews'));
});

const card = {
  key: 'now',
  w: 6,
  h: 2,
  config: { data: 'status', show: 'tiles', fields: [], only: {} },
};

it('has no views until somebody sets them up', async () => {
  expect(await (await as('viewer').request('/')).json()).toEqual({ views: [], deleted: [] });
});

it('adds new views in the order they are sent, trims names and gives each version 1', async () => {
  const res = await put('owner', {
    views: [
      { id: 'a', version: 0, name: ' Driving ', cards: [card] },
      { id: 'b', version: 0, name: 'Video', cards: [] },
    ],
  });
  expect(res.status).toBe(200);
  expect(await read()).toEqual([
    { id: 'a', version: 1, name: 'Driving', cards: [card] },
    { id: 'b', version: 1, name: 'Video', cards: [] },
  ]);
});

it('refuses a view without a name or version, and a role that may not write settings', async () => {
  expect(
    (await put('owner', { views: [{ id: 'a', version: 0, name: ' ', cards: [] }] })).status,
  ).toBe(400);
  expect((await put('owner', { views: [{ id: 'a', name: 'A', cards: [] }] })).status).toBe(400);
  expect((await put('viewer', { views: [] })).status).toBe(403);
});

it("keeps a card's place, and refuses a card placed outside the grid", async () => {
  const placed = { ...card, key: 'map', x: 6, y: 4 };
  expect(
    (
      await put('owner', {
        views: [{ id: 'a', version: 0, name: 'A', cards: [card, placed] }],
      })
    ).status,
  ).toBe(200);
  expect((await read())[0]?.cards).toEqual([card, placed]);
  expect(
    (
      await put('owner', {
        views: [{ id: 'a', version: 1, name: 'A', cards: [{ ...card, x: -1 }] }],
      })
    ).status,
  ).toBe(400);
});

it('reads a view stored without a version or target as version 1 for every unit', async () => {
  const old = { id: 'old', name: 'Old', cards: [] };
  await db.insert(setting).values({ key: 'unitViews', value: { views: [old] } });
  expect(await readAll()).toEqual({ views: [{ ...old, version: 1 }], deleted: [] });
  expect(
    (
      await put('owner', {
        views: [{ id: 'old', version: 1, name: 'New', cards: [] }],
      })
    ).status,
  ).toBe(200);
  expect(await read()).toEqual([{ id: 'old', version: 2, name: 'New', cards: [] }]);
});

it('keeps both saves of different views made from the same starting state', async () => {
  expect(
    (
      await put('owner', {
        views: [
          { id: 'a', version: 0, name: 'A', cards: [] },
          { id: 'b', version: 0, name: 'B', cards: [] },
        ],
      })
    ).status,
  ).toBe(200);
  // Both people read a@1 and b@1.
  expect(
    (await put('owner', { views: [{ id: 'a', version: 1, name: 'A changed', cards: [] }] })).status,
  ).toBe(200);
  const second = await put('owner', {
    views: [{ id: 'b', version: 1, name: 'B changed', cards: [] }],
  });
  expect(second.status).toBe(200);
  expect((await read()).map(({ id, name, version }) => [id, name, version])).toEqual([
    ['a', 'A changed', 2],
    ['b', 'B changed', 2],
  ]);
});

it('refuses a save over a newer version of the same view and keeps what is stored', async () => {
  await put('owner', { views: [{ id: 'a', version: 0, name: 'A', cards: [] }] });
  expect(
    (await put('owner', { views: [{ id: 'a', version: 1, name: 'A first', cards: [] }] })).status,
  ).toBe(200);
  const stale = await put('owner', {
    views: [{ id: 'a', version: 1, name: 'A stale', cards: [] }],
  });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { error: string }).error).toContain(
    'changed since you opened it',
  );
  expect(await read()).toEqual([{ id: 'a', version: 2, name: 'A first', cards: [] }]);
});

it('refuses a delete over a newer version and an edit of a view somebody deleted', async () => {
  await put('owner', {
    views: [
      { id: 'a', version: 0, name: 'A', cards: [] },
      { id: 'b', version: 0, name: 'B', cards: [] },
    ],
  });
  await put('owner', { views: [{ id: 'a', version: 1, name: 'A first', cards: [] }] });
  expect((await put('owner', { views: [], removed: [{ id: 'a', version: 1 }] })).status).toBe(409);
  expect((await put('owner', { views: [], removed: [{ id: 'b', version: 1 }] })).status).toBe(200);
  expect((await read()).map((v) => v.id)).toEqual(['a']);
  const edit = await put('owner', {
    views: [{ id: 'b', version: 1, name: 'B again', cards: [] }],
  });
  expect(edit.status).toBe(409);
  expect(((await edit.json()) as { error: string }).error).toContain('was deleted');
});

it('keeps views another person added while tabs were moved, after the order sent', async () => {
  await put('owner', {
    views: [
      { id: 'a', version: 0, name: 'A', cards: [] },
      { id: 'b', version: 0, name: 'B', cards: [] },
    ],
  });
  await put('owner', { views: [{ id: 'c', version: 0, name: 'C', cards: [] }] });
  // The second person knew only a and b when they moved b before a.
  expect((await put('owner', { views: [], order: ['b', 'a'] })).status).toBe(200);
  expect(await read()).toEqual([
    { id: 'b', version: 1, name: 'B', cards: [] },
    { id: 'a', version: 1, name: 'A', cards: [] },
    { id: 'c', version: 1, name: 'C', cards: [] },
  ]);
});

it('keeps the group or the unit a view is for, and names it in the audit row without versions', async () => {
  const views = [
    { id: 'all', version: 0, name: 'All', cards: [] },
    { id: 'vans', version: 0, name: 'Vans', cards: [], shownOn: { groupId: 'g1' } },
    { id: 'one', version: 0, name: 'One', cards: [], shownOn: { unitId: 'v1' } },
  ];
  expect((await put('owner', { views })).status).toBe(200);
  expect(await read()).toEqual(views.map((v) => ({ ...v, version: 1 })));
  const [row] = await db.select().from(audit).orderBy(desc(audit.at)).limit(1);
  expect(row).toMatchObject({
    action: 'unit-views.write',
    detail: { views: views.map(({ version: _version, ...v }) => ({ ...v, cards: 0 })) },
  });
  expect(JSON.stringify(row?.detail)).not.toContain('version');
});

it('refuses a view for both a group and a unit, a view both changed and removed, and one too many', async () => {
  const both = {
    id: 'x',
    version: 0,
    name: 'X',
    cards: [],
    shownOn: { groupId: 'g1', unitId: 'v1' },
  };
  expect((await put('owner', { views: [both] })).status).toBe(400);
  const one = { id: 'y', version: 0, name: 'Y', cards: [] };
  expect((await put('owner', { views: [one], removed: [{ id: 'y', version: 1 }] })).status).toBe(
    400,
  );
  const many = Array.from({ length: limits.dashboards.unitViews + 1 }, (_, n) => ({
    id: `m${n}`,
    version: 0,
    name: `M${n}`,
    cards: [],
  }));
  expect((await put('owner', { views: many })).status).toBe(400);
});

it('keeps a deleted view whole with its target for the restore window', async () => {
  const target = { shownOn: { groupId: 'g1' } };
  await put('owner', {
    views: [
      { id: 'a', version: 0, name: 'A', cards: [card], ...target },
      { id: 'b', version: 0, name: 'B', cards: [] },
    ],
  });
  expect((await put('owner', { views: [], removed: [{ id: 'a', version: 1 }] })).status).toBe(200);
  expect(await read()).toEqual([{ id: 'b', version: 1, name: 'B', cards: [] }]);
  const [gone] = await readDeleted();
  expect(gone).toMatchObject({ id: 'a', version: 1, name: 'A', cards: [card], ...target });
  expect(gone).toBeTruthy();
  expect(new Date(gone!.purgeAfter).getTime() - new Date(gone!.deletedAt).getTime()).toBe(
    limits.trash.days * 86_400_000,
  );
});

it('restores a deleted view with its cards and target at the next version, appended last', async () => {
  await put('owner', {
    views: [
      { id: 'a', version: 0, name: 'A', cards: [card], shownOn: { unitId: 'v1' } },
      { id: 'b', version: 0, name: 'B', cards: [] },
    ],
  });
  await put('owner', { views: [], removed: [{ id: 'a', version: 1 }] });
  const res = await put('owner', { views: [], restored: [{ id: 'a', version: 1 }] });
  expect(res.status).toBe(200);
  expect(await read()).toEqual([
    { id: 'b', version: 1, name: 'B', cards: [] },
    { id: 'a', version: 2, name: 'A', cards: [card], shownOn: { unitId: 'v1' } },
  ]);
  expect(await readDeleted()).toEqual([]);
  const [row] = await db.select().from(audit).orderBy(desc(audit.at)).limit(1);
  expect(row).toMatchObject({ action: 'unit-views.write' });
});

it('refuses a restore of a missing or changed deleted view, and leaves the deleted view', async () => {
  await put('owner', { views: [{ id: 'a', version: 0, name: 'A', cards: [] }] });
  await put('owner', { views: [], removed: [{ id: 'a', version: 1 }] });
  expect((await put('owner', { views: [], restored: [{ id: 'a', version: 2 }] })).status).toBe(409);
  expect((await put('owner', { views: [], restored: [{ id: 'gone', version: 1 }] })).status).toBe(
    409,
  );
  expect((await readDeleted()).map((v) => v.id)).toEqual(['a']);
});

it('refuses a view id in more than one operation, and a new view reusing a deleted id', async () => {
  await put('owner', { views: [{ id: 'a', version: 0, name: 'A', cards: [] }] });
  await put('owner', { views: [], removed: [{ id: 'a', version: 1 }] });
  expect(
    (
      await put('owner', {
        views: [{ id: 'a', version: 0, name: 'New', cards: [] }],
        restored: [{ id: 'a', version: 1 }],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await put('owner', {
        views: [],
        removed: [{ id: 'a', version: 1 }],
        restored: [{ id: 'a', version: 1 }],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await put('owner', {
        views: [],
        restored: [
          { id: 'a', version: 1 },
          { id: 'a', version: 1 },
        ],
      })
    ).status,
  ).toBe(400);
  expect(
    (await put('owner', { views: [{ id: 'a', version: 0, name: 'New', cards: [] }] })).status,
  ).toBe(409);
  expect(
    (await put('owner', { views: [{ id: 'a', version: 1, name: 'Edited', cards: [] }] })).status,
  ).toBe(409);
});

it('refuses a delete past the deleted-view cap rather than dropping a view', async () => {
  const cap = limits.dashboards.deletedUnitViews;
  const many = Array.from({ length: cap }, (_, n) => ({
    id: `d${n}`,
    version: 0,
    name: `D${n}`,
    cards: [],
  }));
  expect((await put('owner', { views: many })).status).toBe(200);
  const removed = many.map((v) => ({ id: v.id, version: 1 }));
  expect((await put('owner', { views: [], removed })).status).toBe(200);
  expect(await readDeleted()).toHaveLength(cap);
  expect(
    (await put('owner', { views: [{ id: 'extra', version: 0, name: 'Extra', cards: [] }] })).status,
  ).toBe(200);
  expect((await put('owner', { views: [], removed: [{ id: 'extra', version: 1 }] })).status).toBe(
    400,
  );
  expect(await readDeleted()).toHaveLength(cap);
});

it('refuses a restore by a viewer', async () => {
  expect((await put('viewer', { views: [], restored: [{ id: 'a', version: 1 }] })).status).toBe(
    403,
  );
});
