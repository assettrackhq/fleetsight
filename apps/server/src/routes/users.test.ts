// A person removed is taken off the alerts that assigned them their cards, and the change is in the
// audit log beside the removal.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { audit, user } = await import('../db/schema.js');
const { getAlert, saveAlert } = await import('../domain/alerts/index.js');
const { users } = await import('./users.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/users', users);

it('takes a removed person off the alerts that assigned them, audited', async () => {
  await db
    .insert(user)
    .values([owner, { ...owner, id: 'u-op', email: 'op@example.com', role: 'operator' }]);
  const saved = await saveAlert(
    {
      name: 'Speeding',
      level: 'high',
      trigger: { kind: 'speed', test: 'above', above: 90 },
      actions: [{ kind: 'task', assignee: 'u-op', note: '' }],
    },
    { id: owner.id, name: owner.name },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));

  expect((await app.request('/users/u-op', { method: 'DELETE' })).status).toBe(200);
  expect((await getAlert(saved.id))?.actions).toEqual([{ kind: 'task', assignee: null, note: '' }]);
  const [row] = await db.select().from(audit).where(eq(audit.action, 'alerts.replace'));
  expect(row).toMatchObject({ target: saved.id, actorId: owner.id });
});

it('revokes a removed person’s API keys in the same transaction, and keeps the row', async () => {
  const { createApiKey, readApiKey } = await import('../access/apikey.js');
  const { apiKey } = await import('../db/schema.js');
  await db.insert(user).values({ ...owner, id: 'u-bob', email: 'bob@example.com', role: 'viewer' });
  const { row, token } = await createApiKey({
    name: 'bob',
    owner: { id: 'u-bob', name: 'Bob', role: 'viewer' },
  });

  expect((await app.request('/users/u-bob', { method: 'DELETE' })).status).toBe(200);
  const [after] = await db.select().from(apiKey).where(eq(apiKey.id, row.id));
  expect(after?.revokedAt).not.toBeNull();
  expect(after?.ownerUserId).toBeNull();
  expect(await readApiKey(token)).toMatchObject({
    unresolved: 'revoked',
    dead: { id: expect.any(String) },
  });
  const [revoke] = await db.select().from(audit).where(eq(audit.action, 'keys.revoke'));
  expect(revoke).toMatchObject({ target: row.id, actorId: owner.id });
  expect(revoke?.detail).toMatchObject({ owner: 'u-bob', personRemoved: 'u-bob' });
});

it('leaves the keys of the last owner live when removing them is refused', async () => {
  const { createApiKey } = await import('../access/apikey.js');
  const { removePerson } = await import('../domain/people/index.js');
  const { apiKey } = await import('../db/schema.js');
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, owner.id));
  await db.insert(user).values({ ...owner, id: 'u-sole', email: 'sole@example.com' });
  const { row } = await createApiKey({
    name: 'sole',
    owner: { id: 'u-sole', name: 'Sole', role: 'owner' },
  });

  expect(await removePerson('u-sole')).toBe('last_owner');
  const [after] = await db.select().from(apiKey).where(eq(apiKey.id, row.id));
  expect(after?.revokedAt).toBeNull();
});
