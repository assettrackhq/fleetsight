import { beforeEach, expect, it, vi } from 'vitest';

const { eq, sql } = await import('drizzle-orm');
const { db, rowsOf } = await import('../../db/client.js');
const { layout, trash, user, vehicle, event } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { DAY_MS } = await import('../../config/time.js');
const { purgeTrash, putInTrash, registerTrashKind, restoreFromTrash, trashPage } = await import(
  './index.js'
);

const USER = 'trash-user';
const by = { id: 'trash-user', name: 'Kim' };

await db.insert(user).values({ id: USER, email: 'trash@test', name: 'Kim', passwordHash: '' });

const restored = vi.fn();
const purged = vi.fn();
registerTrashKind({
  kind: 'layout',
  table: 'layout',
  action: 'settings.write',
  label: (row) => String(row.name),
  restored,
  purged,
});
registerTrashKind({
  kind: 'linked_vehicle',
  table: 'vehicle',
  action: 'settings.write',
  label: (row) => String(row.name),
  links: [{ table: 'event', column: 'vehicle_id' }],
});

beforeEach(async () => {
  await db.delete(trash);
  restored.mockClear();
  purged.mockClear();
});

const aLayout = async (id: string, name: string) => {
  await db.insert(layout).values({
    id,
    userId: USER,
    name,
    tiles: [{ vehicleId: 'van-1', channel: 1, span: 1 }],
  });
};

it('snapshots the row and removes it, listing the label and a purge date', async () => {
  await aLayout('l-put', 'Put Wall');
  const item = await putInTrash('layout', 'l-put', by);
  expect(item).not.toBeNull();
  expect(await db.select().from(layout).where(eq(layout.id, 'l-put'))).toEqual([]);
  const items = (await trashPage()).items;
  expect(items.map((one) => [one.label, one.kind, one.recordId])).toEqual([
    ['Put Wall', 'layout', 'l-put'],
  ]);
  expect(item!.purgeAfter.getTime() - item!.deletedAt.getTime()).toBe(limits.trash.days * DAY_MS);
});

it('restores every column with the same id and empties the trash', async () => {
  await aLayout('l-restore', 'Restore Wall');
  const before = await rowsOf<{ row: Record<string, unknown> }>(
    sql`select to_jsonb(t) as row from layout t where id = ${'l-restore'}`,
  );
  const item = await putInTrash('layout', 'l-restore', by);
  const answer = await restoreFromTrash(item!.id);
  expect(answer && 'item' in answer).toBe(true);
  const after = await rowsOf<{ row: Record<string, unknown> }>(
    sql`select to_jsonb(t) as row from layout t where id = ${'l-restore'}`,
  );
  expect(after).toEqual(before);
  expect((await trashPage()).items).toEqual([]);
  expect(restored).toHaveBeenCalledTimes(1);
  expect(restored.mock.calls[0]?.[0]).toBe('l-restore');
});

it('reports a unique conflict by constraint and keeps the item in the trash', async () => {
  await aLayout('l-conflict', 'Conflict Wall');
  const item = await putInTrash('layout', 'l-conflict', by);
  await aLayout('l-other', 'Conflict Wall');
  expect(await restoreFromTrash(item!.id)).toEqual({ conflict: 'layout_user' });
  expect((await trashPage()).items.map((one) => one.id)).toEqual([item!.id]);
});

it('purges a snapshot whose days are up and calls purged', async () => {
  await aLayout('l-purge', 'Purge Wall');
  const item = await putInTrash('layout', 'l-purge', by);
  await db
    .update(trash)
    .set({ purgeAfter: new Date(Date.now() - 1000) })
    .where(eq(trash.id, item!.id));
  expect(await purgeTrash()).toBe(1);
  expect(purged).toHaveBeenCalledTimes(1);
  expect((await trashPage()).items).toEqual([]);
});

it('ends a purge after a batch of instant refusals or its time budget, keeping the rows', async () => {
  const retention = limits.retention as { batch: number; failedDeleteBudget: number };
  const savedBatch = retention.batch;
  const savedBudget = retention.failedDeleteBudget;
  retention.batch = 3;
  retention.failedDeleteBudget = 120_000;
  purged.mockRejectedValue(new Error('storage down'));
  try {
    for (let i = 0; i < 5; i += 1) {
      await aLayout(`l-refuse-${i}`, `Refuse ${i}`);
      const item = await putInTrash('layout', `l-refuse-${i}`, by);
      await db
        .update(trash)
        .set({ purgeAfter: new Date(Date.now() - 1000) })
        .where(eq(trash.id, item!.id));
    }
    expect(await purgeTrash()).toBe(0);
    expect(purged).toHaveBeenCalledTimes(3);
    expect((await trashPage()).items).toHaveLength(5);

    await db.delete(trash);
    purged.mockReset();
    purged.mockImplementation(
      () => new Promise((_, reject) => setTimeout(() => reject(new Error('storage down')), 20)),
    );
    retention.batch = 50;
    retention.failedDeleteBudget = 30;
    for (let i = 0; i < 4; i += 1) {
      await aLayout(`l-slow-${i}`, `Slow ${i}`);
      const item = await putInTrash('layout', `l-slow-${i}`, by);
      await db
        .update(trash)
        .set({ purgeAfter: new Date(Date.now() - 1000) })
        .where(eq(trash.id, item!.id));
    }
    const result = await purgeTrash();
    expect(result).toBe(0);
    expect(purged.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(purged.mock.calls.length).toBeLessThan(4);
    expect((await trashPage()).items).toHaveLength(4);
  } finally {
    purged.mockReset();
    retention.batch = savedBatch;
    retention.failedDeleteBudget = savedBudget;
  }
});

it('returns null for a missing record and throws for an unregistered kind', async () => {
  expect(await putInTrash('layout', 'nope', by)).toBeNull();
  await expect(putInTrash('nothing', 'nope', by)).rejects.toThrow('unknown trash kind nothing');
});

it('points linked rows back at the record on restore', async () => {
  await db.insert(vehicle).values({ id: 'linked-v', ident: 'linked-v', name: 'Linked Van' });
  await db.insert(event).values({
    id: 'linked-e',
    key: 'linked-e',
    ident: 'linked-v',
    vehicleId: 'linked-v',
    type: 'sos',
    occurredAt: new Date(),
    receivedAt: new Date(),
  });
  const item = await putInTrash('linked_vehicle', 'linked-v', by);
  expect((await db.select().from(event).where(eq(event.id, 'linked-e')))[0]?.vehicleId).toBeNull();
  const answer = await restoreFromTrash(item!.id);
  expect(answer && 'item' in answer).toBe(true);
  expect((await db.select().from(event).where(eq(event.id, 'linked-e')))[0]?.vehicleId).toBe(
    'linked-v',
  );
});
