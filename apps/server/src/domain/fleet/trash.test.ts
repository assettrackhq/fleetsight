import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { event, sensor, trash, tripNote, unitGroup, unitGroupMember, vehicle } = await import(
  '../../db/schema.js'
);
const { pendingReplays } = await import('../../adapters/engine/index.js');
const { deleteUnitGroup, removeUnit } = await import('./index.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');

const by = { id: 'u-trash', name: 'Kim' };

beforeEach(async () => {
  await db.delete(trash);
});

async function seedUnit(id: string, ident: string) {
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
}

it('puts a unit, its sensors and its trip notes in the trash and unlinks its events', async () => {
  await seedUnit('v-put', 'ident-put');
  const removed = await removeUnit('v-put', by);
  expect(removed?.cascade.notes).toBe(1);

  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-put'))).toEqual([]);
  expect(await db.select().from(sensor).where(eq(sensor.vehicleId, 'v-put'))).toEqual([]);
  expect(await db.select().from(tripNote).where(eq(tripNote.vehicleId, 'v-put'))).toEqual([]);
  expect(
    (await db.select().from(event).where(eq(event.id, 'event-v-put')))[0]?.vehicleId,
  ).toBeNull();

  const items = (await trashPage()).items;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: 'vehicle',
    recordId: 'v-put',
    label: 'Van v-put',
    deletedBy: by.id,
    deletedByName: by.name,
  });
});

it('lets a new unit take the ident, and restores the old one with its rows and links', async () => {
  await seedUnit('v-old', 'ident-shared');
  const old = await removeUnit('v-old', by);
  expect(old).toBeDefined();
  const oldItem = (await trashPage()).items.find((item) => item.recordId === 'v-old')!;

  await db.insert(vehicle).values({ id: 'v-new', ident: 'ident-shared', name: 'New' });
  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-new'))).toHaveLength(1);

  await removeUnit('v-new', by);
  const newItem = (await trashPage()).items.find((item) => item.recordId === 'v-new')!;
  const restored = await restoreFromTrash(oldItem.id);
  expect(restored && 'item' in restored).toBe(true);

  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-old'))).toHaveLength(1);
  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-new'))).toEqual([]);
  expect(await db.select().from(sensor).where(eq(sensor.id, 'custom-v-old'))).toHaveLength(1);
  expect(await db.select().from(tripNote).where(eq(tripNote.vehicleId, 'v-old'))).toHaveLength(1);
  expect((await db.select().from(event).where(eq(event.id, 'event-v-old')))[0]?.vehicleId).toBe(
    'v-old',
  );
  expect((await pendingReplays(['v-old'])).has('v-old')).toBe(true);

  expect(await restoreFromTrash(newItem.id)).toEqual({ conflict: 'vehicle_ident_unique' });
  expect((await trashPage()).items.map((item) => item.id)).toEqual([newItem.id]);
});

it('puts a unit group and its members in the trash and restores both', async () => {
  await db.insert(vehicle).values({ id: 'v-member', ident: 'ident-member', name: 'Member' });
  await db.insert(unitGroup).values({ id: 'g-trash', name: 'Crew' });
  await db.insert(unitGroupMember).values({ groupId: 'g-trash', unitId: 'v-member' });

  const gone = await deleteUnitGroup('g-trash', by);
  expect(gone).toMatchObject({ id: 'g-trash', name: 'Crew' });
  expect(await db.select().from(unitGroup).where(eq(unitGroup.id, 'g-trash'))).toEqual([]);
  expect(
    await db.select().from(unitGroupMember).where(eq(unitGroupMember.groupId, 'g-trash')),
  ).toEqual([]);

  const item = (await trashPage()).items.find((one) => one.recordId === 'g-trash')!;
  expect(item).toMatchObject({ kind: 'unit_group', label: 'Crew', deletedBy: by.id });
  expect(await restoreFromTrash(item.id)).toMatchObject({ item: { recordId: 'g-trash' } });
  expect(await db.select().from(unitGroup).where(eq(unitGroup.id, 'g-trash'))).toHaveLength(1);
  expect(
    await db.select().from(unitGroupMember).where(eq(unitGroupMember.groupId, 'g-trash')),
  ).toHaveLength(1);
});
