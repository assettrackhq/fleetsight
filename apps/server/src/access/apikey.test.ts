// Pins how a key resolves: as its owner, with the owner's role as it stands at the call, never past
// the key ceiling, and not at all once nobody owns it.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { apiKey, user } = await import('../db/schema.js');
const { createApiKey, keyCeiling, readApiKey } = await import('./apikey.js');

const person = (id: string, role: 'owner' | 'operator' | 'viewer') =>
  db.insert(user).values({ id, email: `${id}@example.com`, name: id, role, passwordHash: 'x' });

/** A key whose stored role and set say less than its owner holds, so a read that trusted the row
 *  would show it. */
async function keyOf(ownerUserId: string | null) {
  const { row, token } = await createApiKey({
    name: 'k',
    owner: { id: 'u-mint', name: 'x', role: 'viewer' },
  });
  await db.update(apiKey).set({ ownerUserId, actions: [] }).where(eq(apiKey.id, row.id));
  return token;
}

await person('u-mint', 'viewer');

const resolved = async (token: string) => {
  const read = await readApiKey(token);
  if (!read || !('key' in read)) throw new Error(JSON.stringify(read));
  return read.key;
};

it('acts with its owner’s current role and ceiling, so a demotion bites on the next call', async () => {
  await person('u-op', 'operator');
  const token = await keyOf('u-op');

  const first = await resolved(token);
  expect(first.role).toBe('operator');
  expect(first.actions).toEqual(keyCeiling('operator'));

  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, 'u-op'));
  const next = await resolved(token);
  expect(next.role).toBe('viewer');
  expect(next.actions).toEqual(keyCeiling('viewer'));
});

it('keeps an owner’s key inside the ceiling', async () => {
  await person('u-own', 'owner');
  const key = await resolved(await keyOf('u-own'));
  expect(key.role).toBe('owner');
  for (const action of ['keys.write', 'users.write', 'media.delete'] as const) {
    expect(key.actions).not.toContain(action);
  }
});

it('resolves a key with no owner as revoked, whatever its stored role', async () => {
  expect(await readApiKey(await keyOf(null))).toMatchObject({
    unresolved: 'revoked',
    dead: { id: expect.any(String) },
  });
});

it('resolves as revoked when the key and its owner sit in different organisations', async () => {
  const { acrossOrgs } = await import('../db/org.js');
  const { organization } = await import('../db/schema.js');
  await person('u-cross', 'owner');
  const token = await keyOf('u-cross');
  await acrossOrgs(() => db.insert(organization).values({ id: 'elsewhere', name: 'Elsewhere' }));
  await acrossOrgs(() =>
    db.update(apiKey).set({ orgId: 'elsewhere' }).where(eq(apiKey.ownerUserId, 'u-cross')),
  );
  expect(await readApiKey(token)).toMatchObject({
    unresolved: 'revoked',
    dead: { id: expect.any(String) },
  });
});
