import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { event, telemetry, vehicle } = await import('../db/schema.js');
const { cameras, vehicles } = await import('./vehicles.js');
const { auditLog } = await import('./audit.js');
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
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

let caller: User = owner;
const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', caller);
  await next();
});
app.route('/vehicles', vehicles);
app.route('/cameras', cameras);
app.route('/audit', auditLog);

const post = (body: unknown) =>
  app.request('/vehicles', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

it('lists a camera that dialled in unclaimed, then gives its events to the unit that claims it', async () => {
  const at = new Date('2026-12-01T10:00:00Z');
  await db.insert(telemetry).values({ ident: '2081107352', at });
  await db.insert(event).values({
    id: 'e1',
    key: 'e1',
    ident: '2081107352',
    type: 'sos',
    occurredAt: at,
    receivedAt: at,
  });

  const waiting = (await (await app.request('/cameras/knocking')).json()) as {
    cameras: { ident: string; firstSeenAt: string }[];
  };
  expect(waiting.cameras).toEqual([
    { ident: '2081107352', firstSeenAt: at.toISOString(), lastSeenAt: at.toISOString(), ip: '' },
  ]);

  const res = await post({ name: 'Van 1', ident: '2081107352', cameraChannels: 4 });
  expect(res.status).toBe(201);
  const made = (await res.json()) as { id: string; cameraChannels: number };
  expect(made.cameraChannels).toBe(4);
  expect((await db.select().from(event))[0]?.vehicleId).toBe(made.id);

  const after = (await (await app.request('/cameras/knocking')).json()) as { cameras: unknown[] };
  expect(after.cameras).toEqual([]);

  /// One device, one unit.
  expect((await post({ name: 'Van 2', ident: '2081107352' })).status).toBe(409);
  expect((await post({ name: '', ident: 'x' })).status).toBe(400);
  expect((await post({ name: 'Van 3', ident: 'y', cameraChannels: 0 })).status).toBe(400);
});

it('removes a unit and keeps what it recorded', async () => {
  const unit = (await db.select().from(vehicle))[0];
  if (!unit) throw new Error('no unit to remove');
  expect((await app.request(`/vehicles/${unit.id}`, { method: 'DELETE' })).status).toBe(200);
  expect(await db.select().from(vehicle)).toEqual([]);
  expect((await db.select().from(event))[0]?.vehicleId).toBeNull();
  expect((await app.request(`/vehicles/${unit.id}`, { method: 'DELETE' })).status).toBe(404);
});

it('pages the audit log newest first, filters it, and shows it to owners only', async () => {
  const page = (await (await app.request('/audit?page=1&pageSize=1')).json()) as {
    entries: { action: string; detail: string; actorKind: string }[];
    total: number;
  };
  expect(page.total).toBe(2);
  expect(page.entries).toHaveLength(1);
  expect(JSON.parse(page.entries[0]?.detail ?? '{}')).toMatchObject({ unit: 'removed' });
  expect(page.entries[0]?.actorKind).toBe('person');

  const found = (await (await app.request('/audit?q=Owner&action=settings')).json()) as {
    total: number;
  };
  expect(found.total).toBe(2);
  const none = (await (await app.request('/audit?action=keys')).json()) as { total: number };
  expect(none.total).toBe(0);

  caller = { ...owner, role: 'operator' };
  expect((await app.request('/audit')).status).toBe(403);
  expect((await post({ name: 'Van 9', ident: 'z' })).status).toBe(403);
  caller = owner;
});
