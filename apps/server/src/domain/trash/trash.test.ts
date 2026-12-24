import { beforeEach, expect, it, vi } from 'vitest';

const { eq, sql } = await import('drizzle-orm');
const { db, rowsOf } = await import('../../db/client.js');
const { acrossOrgs, asOwner } = await import('../../db/org.js');
const { layout, organization, trash, user, vehicle, event } = await import('../../db/schema.js');
const { deps } = await import('../../ports/index.js');
const { lockLiveOrganization } = await import('../settings/index.js');
const { limits } = await import('../../config/limits.js');
const { DAY_MS } = await import('../../config/time.js');
const { serially, unitLane, waitingKeys } = await import('../../adapters/engine/index.js');
const { dropFromTrash, purgeTrash, putInTrash, registerTrashKind, restoreFromTrash, trashPage } =
  await import('./index.js');

const USER = 'trash-user';
const by = { id: 'trash-user', name: 'Kim' };

await db.insert(user).values({ id: USER, email: 'trash@test', name: 'Kim', passwordHash: '' });

const restored = vi.fn();
const purged = vi.fn();
const gatedRestored = vi.fn();
const gatedPurged = vi.fn();
const GATED_LANE = unitLane('restore-race');
registerTrashKind({
  kind: 'gated_layout',
  table: 'layout',
  action: 'settings.write',
  label: (row) => String(row.name),
  lanes: () => [GATED_LANE],
  restored: gatedRestored,
  purged: gatedPurged,
});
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
  gatedRestored.mockClear();
  gatedPurged.mockClear();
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

it('rejects a drop whose delete fails, leaving the purge date and row alone', async () => {
  await aLayout('l-drop-fail', 'Drop Fail');
  const item = await putInTrash('layout', 'l-drop-fail', by);
  const due = new Date(Date.now() + 60_000);
  await db.update(trash).set({ purgeAfter: due }).where(eq(trash.id, item!.id));
  await asOwner(() =>
    db.execute(sql`create function trash_delete_fails() returns trigger language plpgsql as $$
      begin raise exception 'delete refused'; end $$`),
  );
  await asOwner(() =>
    db.execute(sql`create trigger trash_delete_fails before delete on trash
      for each row execute function trash_delete_fails()`),
  );
  try {
    await expect(dropFromTrash(item!.id)).rejects.toMatchObject({
      cause: { message: 'delete refused' },
    });
  } finally {
    await asOwner(() => db.execute(sql`drop function trash_delete_fails() cascade`));
  }
  const left = (await trashPage()).items.find((one) => one.id === item!.id);
  expect(left?.purgeAfter.getTime()).toBe(due.getTime());
  expect(purged).toHaveBeenCalledTimes(1);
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

const queuedOn = async (lane: string) => {
  for (let tries = 0; tries < 1_000; tries++) {
    if (waitingKeys().includes(lane)) return;
    await new Promise<void>((done) => setImmediate(done));
  }
  throw new Error(`nothing queued on ${lane}`);
};

const holdLane = (lane: string) => {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  const turn = serially(lane, () => parked);
  return { turn, release: () => release() };
};

it('returns null and restores nothing when the snapshot was dropped while the restore waited', async () => {
  await aLayout('l-race-drop', 'Race Drop');
  const item = await putInTrash('gated_layout', 'l-race-drop', by);
  const holder = holdLane(GATED_LANE);
  const restoring = restoreFromTrash(item!.id);
  await queuedOn(GATED_LANE);
  expect(await dropFromTrash(item!.id)).toBe(true);
  holder.release();
  await holder.turn;
  expect(await restoring).toBeNull();
  expect(gatedRestored).not.toHaveBeenCalled();
  expect(await db.select().from(layout).where(eq(layout.id, 'l-race-drop'))).toEqual([]);
  expect((await trashPage()).items).toEqual([]);
});

it('returns null and restores nothing when a drop holds the snapshot the restore waited on', async () => {
  await aLayout('l-race-back', 'Race Back');
  const item = await putInTrash('gated_layout', 'l-race-back', by);
  let reachedPurge = () => {};
  const purgeStarted = new Promise<void>((done) => (reachedPurge = done));
  let releasePurge = () => {};
  gatedPurged.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        reachedPurge();
        releasePurge = done;
      }),
  );
  const holder = holdLane(GATED_LANE);
  const restoring = restoreFromTrash(item!.id);
  await queuedOn(GATED_LANE);
  const dropping = dropFromTrash(item!.id);
  await purgeStarted;
  holder.release();
  await holder.turn;
  releasePurge();
  expect(await dropping).toBe(true);
  expect(await restoring).toBeNull();
  expect(gatedRestored).not.toHaveBeenCalled();
  expect(await db.select().from(layout).where(eq(layout.id, 'l-race-back'))).toEqual([]);
  expect((await trashPage()).items).toEqual([]);
});

it('leaves a drop nothing to purge when the restore already took the snapshot', async () => {
  await aLayout('l-race-won', 'Race Won');
  const item = await putInTrash('gated_layout', 'l-race-won', by);
  let reachedRestored = () => {};
  const restoredStarted = new Promise<void>((done) => (reachedRestored = done));
  let releaseRestored = () => {};
  gatedRestored.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        reachedRestored();
        releaseRestored = done;
      }),
  );
  const restoring = restoreFromTrash(item!.id);
  await restoredStarted;
  expect(await dropFromTrash(item!.id)).toBe(false);
  expect(gatedPurged).not.toHaveBeenCalled();
  releaseRestored();
  await expect(restoring).resolves.toMatchObject({ item: { recordId: 'l-race-won' } });
  expect(gatedRestored).toHaveBeenCalledTimes(1);
  expect(await db.select().from(layout).where(eq(layout.id, 'l-race-won'))).toHaveLength(1);
  expect((await trashPage()).items).toEqual([]);
});

it('returns null and restores nothing when a purge holds the snapshot the restore waited on', async () => {
  await aLayout('l-race-purge', 'Race Purge');
  const item = await putInTrash('gated_layout', 'l-race-purge', by);
  await db
    .update(trash)
    .set({ purgeAfter: new Date(Date.now() - 1000) })
    .where(eq(trash.id, item!.id));
  let reachedPurge = () => {};
  const purgeStarted = new Promise<void>((done) => (reachedPurge = done));
  let releasePurge = () => {};
  gatedPurged.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        reachedPurge();
        releasePurge = done;
      }),
  );
  const purging = purgeTrash();
  await purgeStarted;
  const restoring = restoreFromTrash(item!.id);
  releasePurge();
  expect(await purging).toBe(1);
  expect(await restoring).toBeNull();
  expect(gatedRestored).not.toHaveBeenCalled();
  expect(await db.select().from(layout).where(eq(layout.id, 'l-race-purge'))).toEqual([]);
  expect((await trashPage()).items).toEqual([]);
});

const markOrganization = (deletedAt: Date | null) =>
  acrossOrgs(() => db.update(organization).set({ deletedAt }));

const aTrashedUnit = async (id: string) => {
  await db.insert(vehicle).values({ id, name: id, ident: id });
  const item = await putInTrash('linked_vehicle', id, by);
  if (!item) throw new Error('the unit did not reach the trash');
  return item;
};

const unitsNamed = (id: string) => db.select().from(vehicle).where(eq(vehicle.id, id));

it('restores nothing into a deleted organisation and keeps the record for its return', async () => {
  const item = await aTrashedUnit('v-org-gone');
  await markOrganization(new Date());
  try {
    expect(await restoreFromTrash(item.id)).toBeNull();
    expect(await unitsNamed('v-org-gone')).toEqual([]);
    expect((await trashPage()).items.map((one) => one.id)).toEqual([item.id]);
  } finally {
    await markOrganization(null);
  }
  expect(await restoreFromTrash(item.id)).toMatchObject({ item: { id: item.id } });
  expect(await unitsNamed('v-org-gone')).toHaveLength(1);
});

/// Needs a database with several connections: set FS_TEST_DATABASE_URL to a disposable Postgres.
it.skipIf(deps().database.singleConnection)(
  'restores nothing when the organisation is deleted while the restore waits',
  async () => {
    const item = await aTrashedUnit('v-org-race');
    let commit = () => {};
    const held = new Promise<void>((done) => (commit = done));
    let locked = () => {};
    const holding = new Promise<void>((done) => (locked = done));
    const deleting = db.transaction(async (tx) => {
      await lockLiveOrganization(tx);
      locked();
      await held;
      await acrossOrgs(() => tx.update(organization).set({ deletedAt: new Date() }));
    });
    await holding;
    const restoring = restoreFromTrash(item.id);
    try {
      await vi.waitFor(async () => {
        const waiting = await asOwner(() =>
          rowsOf<{ count: number }>(sql`
            select count(*)::int as count from pg_stat_activity
            where wait_event_type = 'Lock' and datname = current_database()`),
        );
        expect(waiting[0]?.count).toBe(1);
      });
    } finally {
      commit();
      await deleting;
    }
    try {
      expect(await restoring).toBeNull();
      expect(await unitsNamed('v-org-race')).toEqual([]);
      expect((await trashPage()).items.map((one) => one.id)).toEqual([item.id]);
    } finally {
      await markOrganization(null);
    }
  },
);
