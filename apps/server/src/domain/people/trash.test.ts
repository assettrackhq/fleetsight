import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { event, invite, layout, trash, user } = await import('../../db/schema.js');
const { removePerson } = await import('./index.js');
const { makeInvite, withdrawInvite } = await import('../../access/invite.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');

const by = { id: 'u-remover', name: 'Kim' };

beforeEach(async () => {
  await db.delete(trash);
});

const person = async (id: string, email: string, role: 'owner' | 'viewer' = 'viewer') =>
  (
    await db
      .insert(user)
      .values({ id, email, name: `Person ${id}`, role, passwordHash: 'x' })
      .returning()
  )[0]!;

it('puts a person and their layouts in the trash, unlinks their rows and restores them', async () => {
  await person('u-owner-a', 'owner-a@example.com', 'owner');
  await person('u-owner-b', 'owner-b@example.com', 'owner');
  await person('u-target', 'target@example.com');
  await db.insert(layout).values({ id: 'l-target', userId: 'u-target', name: 'Wall', tiles: [] });
  await db.insert(event).values({
    id: 'e-target',
    key: 'e-target',
    ident: 'ident-target',
    assigneeId: 'u-target',
    type: 'sos',
    occurredAt: new Date('2026-01-01T00:00:00Z'),
    receivedAt: new Date('2026-01-01T00:00:00Z'),
  });

  expect(await removePerson('u-target', by)).toEqual({ revoked: [] });
  expect(await db.select().from(user).where(eq(user.id, 'u-target'))).toEqual([]);
  expect(await db.select().from(layout).where(eq(layout.userId, 'u-target'))).toEqual([]);
  expect((await db.select().from(event).where(eq(event.id, 'e-target')))[0]?.assigneeId).toBeNull();

  const items = (await trashPage()).items;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: 'person',
    recordId: 'u-target',
    label: 'Person u-target',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  const restored = await restoreFromTrash(items[0]!.id);
  expect(restored && 'item' in restored).toBe(true);
  expect(await db.select().from(user).where(eq(user.id, 'u-target'))).toHaveLength(1);
  expect(await db.select().from(layout).where(eq(layout.id, 'l-target'))).toHaveLength(1);
  expect((await db.select().from(event).where(eq(event.id, 'e-target')))[0]?.assigneeId).toBe(
    'u-target',
  );
});

it('lets a new person take the address while the old one is in the trash', async () => {
  await person('u-owner2-a', 'owner2-a@example.com', 'owner');
  await person('u-owner2-b', 'owner2-b@example.com', 'owner');
  await person('u-gone', 'shared@example.com');

  await removePerson('u-gone', by);
  const item = (await trashPage()).items.find((one) => one.recordId === 'u-gone')!;
  await person('u-new', 'shared@example.com');

  expect(await restoreFromTrash(item.id)).toEqual({ conflict: 'user_email_unique' });
  expect((await trashPage()).items.map((one) => one.id)).toEqual([item.id]);
});

it('puts an invitation in the trash and restores it', async () => {
  await person('u-owner3-a', 'owner3-a@example.com', 'owner');
  const { row } = await makeInvite({
    email: 'invited@example.com',
    role: 'viewer',
    createdBy: 'u-owner3-a',
  });

  expect(await withdrawInvite(row.id, by)).toBe(true);
  expect(await db.select().from(invite).where(eq(invite.id, row.id))).toEqual([]);
  expect(await withdrawInvite('no-such-invite', by)).toBe(false);

  const items = (await trashPage()).items;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: 'invite',
    recordId: row.id,
    label: 'invited@example.com',
    deletedBy: by.id,
  });

  expect(await restoreFromTrash(items[0]!.id)).toMatchObject({ item: { recordId: row.id } });
  expect(await db.select().from(invite).where(eq(invite.id, row.id))).toHaveLength(1);
});
