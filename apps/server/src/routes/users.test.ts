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
