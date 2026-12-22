import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { settings } = await import('./settings.js');
const { mayShare, readSettings } = await import('../domain/settings/settings.js');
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

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/', settings);

const get = async () => (await app.request('/')).json() as Promise<Record<string, unknown>>;
const put = (body: unknown) =>
  app.request('/', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

it('answers every field the console asks for, before anything is written', async () => {
  const fresh = await get();
  /// Until an owner names the fleet it is called what the install is called: a blank field on a
  /// first run looks like a load that failed.
  expect(fresh).toMatchObject({
    installName: 'Routly Core',
    fleetName: 'Routly Core',
    timezone: 'UTC',
    sharing: { defaultExpiryDays: 7, whoMayShare: ['owner', 'operator'] },
  });
  /// Distances belong to each person now, so the organisation no longer carries a unit.
  expect(fresh).not.toHaveProperty('distance');
});

it('keeps the fleet name and the zone, and ignores no-longer-stored distance', async () => {
  const saved = await (await put({ fleetName: 'Demo fleet', timezone: 'Europe/Stockholm' })).json();
  expect(saved).toMatchObject({ fleetName: 'Demo fleet', timezone: 'Europe/Stockholm' });
  /// The install keeps its own name: renaming the fleet is not renaming the server.
  expect(saved).toMatchObject({ installName: 'Routly Core' });

  expect((await put({ distance: 'mi' })).status).toBe(200);
  expect(await get()).not.toHaveProperty('distance');
});

it('refuses a zone it cannot use, rather than storing it', async () => {
  const before = (await get()).timezone;
  const zone = await put({ timezone: 'Mars/Olympus' });
  expect(zone.status).toBe(400);
  expect(await zone.json()).toMatchObject({ error: 'no such time zone: Mars/Olympus' });
  expect((await get()).timezone).toBe(before);
});

it('narrows who may share, and refuses a role that could never share anyway', async () => {
  expect(await mayShare('operator')).toBe(true);

  const off = await put({ sharing: { defaultExpiryDays: 14, whoMayShare: ['owner'] } });
  expect(off.status).toBe(200);
  /// The point of the setting: `rbac` still allows an operator to share, and this install does not.
  expect(await mayShare('operator')).toBe(false);
  expect(await mayShare('owner')).toBe(true);
  expect((await readSettings()).sharing.defaultExpiryDays).toBe(14);

  /// A viewer may not share whatever this list says, so ticking it is told off instead of being
  /// quietly dropped on the next reload.
  const viewer = await put({ sharing: { defaultExpiryDays: 7, whoMayShare: ['owner', 'viewer'] } });
  expect(viewer.status).toBe(400);
  expect(await viewer.json()).toMatchObject({ error: 'a viewer never shares a clip' });

  const long = await put({ sharing: { defaultExpiryDays: 90, whoMayShare: ['owner'] } });
  expect(long.status).toBe(400);
  expect(await long.json()).toMatchObject({ error: 'a link lasts between 1 and 30 days' });

  /// None of the three refusals touched what was stored.
  expect((await readSettings()).sharing).toEqual({ defaultExpiryDays: 14, whoMayShare: ['owner'] });
});
