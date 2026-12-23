import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { interval, trash, vehicle, zone, zoneGroup, zoneGroupZone } = await import(
  '../../db/schema.js'
);
const { deleteZone, deleteZoneGroup, getZone } = await import('./index.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');

const by = { id: 'u-trash', name: 'Kim' };

beforeEach(async () => {
  await db.delete(trash);
});

async function seedZone(id: string, name: string) {
  await db.insert(zone).values({
    id,
    name,
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
}

it('puts a zone, its group memberships and its visits in the trash and restores them', async () => {
  await db.insert(vehicle).values({ id: 'v-visit', ident: 'visit-van', name: 'Visit Van' });
  await seedZone('z-old', 'Depot');
  await db.insert(zoneGroup).values({ id: 'g-depot', name: 'Depot Group' });
  await db.insert(zoneGroupZone).values({ groupId: 'g-depot', zoneId: 'z-old' });
  await db.insert(interval).values({
    id: 'iv-old',
    vehicleId: 'v-visit',
    type: 'geofence-visit',
    begin: new Date('2026-01-01T00:00:00Z'),
    end: new Date('2026-01-01T00:10:00Z'),
    partitionKey: 'z-old',
    metrics: {},
  });

  const gone = await deleteZone('z-old', by);
  expect(gone).toMatchObject({ id: 'z-old', name: 'Depot' });
  expect(await db.select().from(zone).where(eq(zone.id, 'z-old'))).toEqual([]);
  expect(await db.select().from(zoneGroupZone).where(eq(zoneGroupZone.zoneId, 'z-old'))).toEqual(
    [],
  );
  expect(await db.select().from(interval).where(eq(interval.partitionKey, 'z-old'))).toEqual([]);

  const item = (await trashPage()).items.find((one) => one.recordId === 'z-old')!;
  expect(item).toMatchObject({
    kind: 'zone',
    label: 'Depot',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  expect(await restoreFromTrash(item.id)).toMatchObject({ item: { recordId: 'z-old' } });
  expect((await getZone('z-old'))?.name).toBe('Depot');
  expect(
    await db.select().from(zoneGroupZone).where(eq(zoneGroupZone.zoneId, 'z-old')),
  ).toHaveLength(1);
  expect(await db.select().from(interval).where(eq(interval.partitionKey, 'z-old'))).toHaveLength(
    1,
  );

  await deleteZone('z-old', by);
  const again = (await trashPage()).items.find((one) => one.recordId === 'z-old')!;
  await seedZone('z-new', 'Depot');
  expect(await restoreFromTrash(again.id)).toEqual({ conflict: 'zone_name' });
  expect(await db.select().from(zone).where(eq(zone.id, 'z-new'))).toHaveLength(1);
  expect((await trashPage()).items.map((one) => one.id)).toEqual([again.id]);
});

it('puts a zone group and its memberships in the trash and restores both', async () => {
  await seedZone('z-member', 'Member Zone');
  await db.insert(zoneGroup).values({ id: 'g-trash', name: 'Crew' });
  await db.insert(zoneGroupZone).values({ groupId: 'g-trash', zoneId: 'z-member' });

  const gone = await deleteZoneGroup('g-trash', by);
  expect(gone).toMatchObject({ id: 'g-trash', name: 'Crew' });
  expect(await db.select().from(zoneGroup).where(eq(zoneGroup.id, 'g-trash'))).toEqual([]);
  expect(await db.select().from(zoneGroupZone).where(eq(zoneGroupZone.groupId, 'g-trash'))).toEqual(
    [],
  );
  expect(await db.select().from(zone).where(eq(zone.id, 'z-member'))).toHaveLength(1);

  const item = (await trashPage()).items.find((one) => one.recordId === 'g-trash')!;
  expect(item).toMatchObject({ kind: 'zone_group', label: 'Crew', deletedBy: by.id });
  expect(await restoreFromTrash(item.id)).toMatchObject({ item: { recordId: 'g-trash' } });
  expect(await db.select().from(zoneGroup).where(eq(zoneGroup.id, 'g-trash'))).toHaveLength(1);
  expect(
    await db.select().from(zoneGroupZone).where(eq(zoneGroupZone.groupId, 'g-trash')),
  ).toHaveLength(1);
});
