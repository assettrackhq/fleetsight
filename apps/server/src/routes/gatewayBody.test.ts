// A gateway that answers and then stalls its body is a gateway not answering: a 502 in the
// shape the console reads, not an unstructured 500.
import { expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { db } = await import('../db/client.js');
const { user, vehicle } = await import('../db/schema.js');
const { live } = await import('./live.js');
const { sdCard } = await import('./sd.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
await db.insert(user).values(owner);
await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van' });

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/live', live);
app.route('/vehicles', sdCard);

const stalled = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new Error('The operation was aborted due to timeout'));
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
global.fetch = vi.fn(async (..._args: Parameters<typeof fetch>) => stalled());

const post = (path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

it('answers 502 when the gateway stalls while the live answer is read', async () => {
  const res = await post('/live/veh1', { channel: 1 });
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'the gateway stopped answering' });
});

it('answers 502 when the gateway stalls while the record answer is read', async () => {
  const res = await post('/live/veh1/record', { channel: 1 });
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'the gateway stopped answering' });
});

it('answers 502 when the gateway stalls while a still is read', async () => {
  const res = await app.request('/vehicles/veh1/frame?channel=1&at=2026-05-01T10:00:00.000Z');
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'gateway unreachable' });
});

it('forwards a start, a health read and a stop through the real live route', async () => {
  const forwarded: unknown[] = [];
  for (const stop of [undefined, false, true]) {
    vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
      forwarded.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const res = await post('/live/veh1/record', {
      channel: 1,
      ...(stop === undefined ? {} : { stop }),
    });
    expect(res.status).toBe(200);
  }
  expect(forwarded).toEqual([
    { channel: 1 },
    { channel: 1, stop: false },
    { channel: 1, stop: true },
  ]);
});
