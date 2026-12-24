// A unit restored from the trash never lands in a deleted organization, including when a restore
// and a deletion overlap. The overlapping cases need several connections: set FS_TEST_DATABASE_URL
// to a disposable Postgres to run them.
import { eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

const { db, rowsOf } = await import('../../db/client.js');
const { asOwner } = await import('../../db/org.js');
const { ORG, event, organization, sensor, setting, trash, tripNote, vehicle } = await import(
  '../../db/schema.js'
);
const { deps } = await import('../../ports/index.js');
const { changeSettings, restoreOrganization, softDeleteOrganization } = await import(
  '../settings/index.js'
);
const { removeUnit } = await import('./index.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');

const by = { id: 'u-trash', name: 'Kim' };
const pooled = it.skipIf(deps().database.singleConnection);
const OWN = ['v-gone', 'v-wait', 'v-back'];

async function seedTrashedUnit(id: string, ident: string) {
  await db.insert(vehicle).values({ id, ident, name: `Van ${id}` });
  await db.insert(sensor).values({
    vehicleId: id,
    id: `custom-${id}`,
    position: 7,
    name: 'Custom',
    type: 'custom',
    formula: '1',
    icon: 'dot',
  });
  await db.insert(tripNote).values({ vehicleId: id, begin: new Date('2026-01-01T00:00:00Z') });
  await db.insert(event).values({
    id: `event-${id}`,
    key: `event-${id}`,
    ident,
    vehicleId: id,
    type: 'sos',
    occurredAt: new Date('2026-01-01T00:00:00Z'),
    receivedAt: new Date('2026-01-01T00:00:00Z'),
  });
  await removeUnit(id, by);
  return (await trashPage()).items.find((one) => one.recordId === id)!;
}

const waitForLocks = async (count: number) => {
  await vi.waitFor(async () => {
    const waiting = await asOwner(() =>
      rowsOf<{ count: number }>(sql`
        select count(*)::int as count from pg_stat_activity
        where wait_event_type = 'Lock' and datname = current_database()`),
    );
    expect(waiting[0]?.count).toBe(count);
  });
};

beforeEach(async () => {
  if ((await db.select().from(organization))[0]?.deletedAt) await restoreOrganization(ORG);
  for (const { id } of await rowsOf<{ id: string }>(sql`select id from vehicle`))
    await removeUnit(id, by);
  await db.delete(trash);
  await db.delete(event).where(
    inArray(
      event.id,
      OWN.map((id) => `event-${id}`),
    ),
  );
});

it('keeps a trashed unit in the trash when its organization has been deleted', async () => {
  const item = await seedTrashedUnit('v-gone', 'ident-gone');
  expect(await softDeleteOrganization('Routly Core')).toEqual({ ok: true });
  try {
    expect(await restoreFromTrash(item.id)).toBeNull();
    expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-gone'))).toEqual([]);
    expect(await db.select().from(sensor).where(eq(sensor.vehicleId, 'v-gone'))).toEqual([]);
    expect(await db.select().from(tripNote).where(eq(tripNote.vehicleId, 'v-gone'))).toEqual([]);
    expect((await trashPage()).items.map((one) => one.id)).toEqual([item.id]);
  } finally {
    await restoreOrganization(ORG);
  }
  expect(await restoreFromTrash(item.id)).toMatchObject({ item: { recordId: 'v-gone' } });
  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-gone'))).toHaveLength(1);
  expect((await trashPage()).items).toEqual([]);
});

pooled('a restore that overlaps a deletion waits for it, then restores nothing', async () => {
  await changeSettings({ installName: 'Routly Core' });
  const item = await seedTrashedUnit('v-wait', 'ident-wait');
  let releaseName = () => {};
  const nameLock = new Promise<void>((done) => (releaseName = done));
  let nameLocked = () => {};
  const ready = new Promise<void>((done) => (nameLocked = done));
  const holdingName = db.transaction(async (tx) => {
    await tx.select().from(setting).where(eq(setting.key, 'installName')).for('update');
    nameLocked();
    await nameLock;
  });
  await ready;
  let restoring: ReturnType<typeof restoreFromTrash> | undefined;
  let deleting: ReturnType<typeof softDeleteOrganization> | undefined;
  try {
    deleting = softDeleteOrganization('Routly Core');
    await waitForLocks(1);
    restoring = restoreFromTrash(item.id);
    await waitForLocks(2);
    releaseName();
    expect(await deleting).toEqual({ ok: true });
    expect(await restoring).toBeNull();
    expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-wait'))).toEqual([]);
    expect((await trashPage()).items.map((one) => one.id)).toEqual([item.id]);
    expect((await db.select().from(organization))[0]?.deletedAt).not.toBeNull();
  } finally {
    releaseName();
    await holdingName;
    await restoring;
    await deleting;
    if ((await db.select().from(organization))[0]?.deletedAt) await restoreOrganization(ORG);
    await db.delete(vehicle).where(eq(vehicle.id, 'v-wait'));
  }
});

pooled(
  'a deletion that overlaps a restore waits for it and counts the unit it put back',
  async () => {
    const id = 'v-back';
    const item = await seedTrashedUnit(id, 'ident-back');
    let releaseEvent = () => {};
    const eventLock = new Promise<void>((done) => (releaseEvent = done));
    let eventLocked = () => {};
    const ready = new Promise<void>((done) => (eventLocked = done));
    const holdingEvent = db.transaction(async (tx) => {
      await tx
        .select()
        .from(event)
        .where(eq(event.id, `event-${id}`))
        .for('update');
      eventLocked();
      await eventLock;
    });
    await ready;
    let restoring: ReturnType<typeof restoreFromTrash> | undefined;
    let deleting: ReturnType<typeof softDeleteOrganization> | undefined;
    try {
      restoring = restoreFromTrash(item.id);
      await waitForLocks(1);
      deleting = softDeleteOrganization('Routly Core');
      await vi.waitFor(async () => {
        const waiting = await asOwner(() =>
          rowsOf<{ count: number }>(sql`
            select count(*)::int as count from pg_stat_activity
            where wait_event_type = 'Lock' and query like 'select%from "organization"%for update'
              and datname = current_database()`),
        );
        expect(waiting[0]?.count).toBe(1);
      });
      releaseEvent();
      await holdingEvent;
      expect(await restoring).toMatchObject({ item: { recordId: id } });
      expect(await deleting).toEqual({ error: 'Delete the 1 remaining unit first', units: 1 });
      expect(await db.select().from(vehicle).where(eq(vehicle.id, id))).toHaveLength(1);
      expect((await trashPage()).items).toEqual([]);
      expect((await db.select().from(organization))[0]?.deletedAt).toBeNull();
    } finally {
      releaseEvent();
      await holdingEvent;
      await restoring;
      await deleting;
      if ((await db.select().from(organization))[0]?.deletedAt) await restoreOrganization(ORG);
      await db.delete(vehicle).where(eq(vehicle.id, id));
    }
  },
);
