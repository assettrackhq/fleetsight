// What deleting a saved layout does: it goes to the trash and a restore brings it back, while
// another person's layout is never touched.
import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { layout, trash, user } = await import('../../db/schema.js');
const { restoreFromTrash, trashKind, trashPage } = await import('../trash/index.js');
const { removeLayout } = await import('./layouts.js');

const OWNER = 'u-layout';
const by = { id: OWNER, name: 'Kim' };

await db
  .insert(user)
  .values({ id: OWNER, email: 'layout-trash@test', name: 'Kim', passwordHash: '' });

beforeEach(async () => {
  await db.delete(trash);
});

it('sends a layout to the trash, refuses another person it, and restores it', async () => {
  await db.insert(layout).values({
    id: 'l-trash',
    userId: OWNER,
    name: 'Ops wall',
    tiles: [{ vehicleId: 'v1', channel: 1, span: 1 }],
  });

  expect(await removeLayout('someone-else', 'l-trash', by)).toBe(false);
  expect(await db.select().from(layout).where(eq(layout.id, 'l-trash'))).toHaveLength(1);

  expect(await removeLayout(OWNER, 'l-trash', by)).toBe(true);
  expect(await db.select().from(layout).where(eq(layout.id, 'l-trash'))).toEqual([]);

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'layout',
    recordId: 'l-trash',
    label: 'Ops wall',
    deletedBy: OWNER,
    deletedByName: 'Kim',
  });
  expect(trashKind('layout')?.action).toBe('video.watch');

  expect(await restoreFromTrash(item!.id)).toMatchObject({
    item: { kind: 'layout', recordId: 'l-trash' },
  });
  expect(await db.select().from(layout).where(eq(layout.id, 'l-trash'))).toMatchObject([
    { id: 'l-trash', userId: OWNER, name: 'Ops wall' },
  ]);
  expect((await trashPage()).items).toEqual([]);
});
