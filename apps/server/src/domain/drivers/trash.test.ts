// What deleting a manual assignment does: it goes to the trash and a restore brings it back.
import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { driver, driverAssignment, trash, vehicle } = await import('../../db/schema.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');
const { assign, deleteAssignment } = await import('./assignments.js');

const by = { id: 'u-driver', name: 'Kim' };

beforeEach(async () => {
  await db.delete(trash);
});

it('sends a manual assignment to the trash and restores it', async () => {
  await db.insert(driver).values({ id: 'd-trash', name: 'Dana' });
  await db.insert(vehicle).values({ id: 'v-trash', ident: 'v-trash', name: 'Van' });
  const made = await assign(
    'd-trash',
    { vehicleId: 'v-trash', beganAt: '2026-01-01T06:00:00Z', endedAt: '2026-01-01T14:00:00Z' },
    null,
  );
  if (!made || 'error' in made) throw new Error(JSON.stringify(made));

  expect(await deleteAssignment('d-trash', made.id, by)).toBe(true);
  expect(await db.select().from(driverAssignment).where(eq(driverAssignment.id, made.id))).toEqual(
    [],
  );

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'driver_assignment',
    recordId: made.id,
    deletedBy: by.id,
    deletedByName: by.name,
  });
  expect(item?.label).toContain('d-trash');

  expect(await restoreFromTrash(item!.id)).toMatchObject({
    item: { kind: 'driver_assignment', recordId: made.id },
  });
  expect(
    await db.select().from(driverAssignment).where(eq(driverAssignment.id, made.id)),
  ).toMatchObject([
    {
      id: made.id,
      driverId: 'd-trash',
      vehicleId: 'v-trash',
      source: 'manual',
      beganAt: new Date('2026-01-01T06:00:00Z'),
      endedAt: new Date('2026-01-01T14:00:00Z'),
    },
  ]);
  expect((await trashPage()).items).toEqual([]);
});
