import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { db } = await import('../db/client.js');
const { eq } = await import('drizzle-orm');
const { audit, vehicle } = await import('../db/schema.js');
const { live } = await import('./live.js');
const { Hono } = await import('hono');

const viewer: User = {
  id: 'u1',
  email: 'viewer@example.com',
  name: 'Viewer',
  role: 'viewer',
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
await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van Alpha' });

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', viewer);
  await next();
});
app.route('/', live);

const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
global.fetch = (async (...args: Parameters<typeof fetch>) => {
  const [input, init] = args;
  asked.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
  return new Response(JSON.stringify({ command: 'ok' }), { status: 200 });
}) as typeof fetch;

const post = (body: unknown) =>
  app.request('/veh1', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

it('plays the card from the moment, ten minutes of it, into the live playlist', async () => {
  asked.length = 0;
  expect((await post({ channel: 2, sub: true, from: '2026-12-08T11:30:00Z' })).status).toBe(200);
  expect(asked).toEqual([
    {
      url: 'http://gateway.test/v1/devices/cam-1/playback',
      body: {
        channel: 2,
        stream: 'sub',
        record: false,
        from: '2026-12-08T11:30:00.000Z',
        to: '2026-12-08T11:40:00.000Z',
      },
    },
  ]);
});

it('stops a card playback with the playback stop, and refuses a moment it cannot read', async () => {
  asked.length = 0;
  await post({ channel: 2, from: '2026-12-08T11:30:00Z', stop: true });
  expect(asked.map((a) => a.url)).toEqual(['http://gateway.test/v1/devices/cam-1/playback/stop']);
  expect((await post({ channel: 1, from: 'soon' })).status).toBe(400);
});

it('arms the recording with the card order for a role that may record', async () => {
  asked.length = 0;
  viewer.role = 'operator';
  await post({ channel: 1, from: '2026-12-08T11:30:00Z', record: true });
  expect(asked[0]?.body.record).toBe(true);
  viewer.role = 'viewer';
  asked.length = 0;
  await post({ channel: 1, from: '2026-12-08T11:30:00Z', record: true });
  expect(asked[0]?.body.record).toBe(false);
  // The audit row says what was sent, not what was asked for.
  const rows = await db.select().from(audit).where(eq(audit.action, 'live.watch'));
  expect(rows.at(-1)?.detail).toMatchObject({ record: false });
});
