// A person's own browser subscription is a write, so it leaves a row naming the person.

import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { audit, user } = await import('../db/schema.js');
const { push } = await import('./push.js');
const { limits } = await import('../config/limits.js');

const me: User = {
  id: 'u-push',
  email: 'push@example.com',
  name: 'Pusher',
  role: 'operator',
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
await db.insert(user).values(me);

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', me);
  await next();
});
app.route('/', push);

const endpoint = `https://${limits.push.hosts[0]}/send/abc`;
const send = (method: 'PUT' | 'DELETE') =>
  app.request('/subscription', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });

it('leaves an audit row when a browser subscribes and when it unsubscribes', async () => {
  expect((await send('PUT')).status).toBe(200);
  expect((await send('DELETE')).status).toBe(200);

  const rows = await db.select().from(audit).where(eq(audit.actorId, 'u-push'));
  expect(rows.map((row) => row.action).sort()).toEqual(['push.subscribe', 'push.unsubscribe']);
});
