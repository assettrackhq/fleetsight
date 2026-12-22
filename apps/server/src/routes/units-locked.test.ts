// An install whose provider adds its units: no new unit, no new ID or protocol on an old one, by any
// door, and the owner cannot lift the lock from settings. Everything else about a unit stays theirs.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { setting, vehicle } = await import('../db/schema.js');
const { vehicles } = await import('./vehicles.js');
const { settings } = await import('./settings.js');
const { WRITES } = await import('../mcp/writes/index.js');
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
app.route('/vehicles', vehicles);
app.route('/settings', settings);

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const CALLER = {
  key: {
    id: 'key-1',
    name: 'Agent',
    role: 'owner',
    prefix: 'fsk_abcd1234',
    hash: 'h',
    createdBy: '',
    createdAt: new Date(),
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: null,
  },
} as Parameters<(typeof WRITES)['add_unit']['run']>[1];

const lock = (on: boolean) =>
  db
    .insert(setting)
    .values({ key: 'unitsLocked', value: on })
    .onConflictDoUpdate({ target: [setting.orgId, setting.key], set: { value: on } });

const code = async (res: Response) => ((await res.json()) as { code?: string }).code;

beforeEach(async () => {
  await db
    .insert(vehicle)
    .values({ id: 'kept', ident: '356789012345001', name: 'Kept', expectedProtocol: 'teltonika' })
    .onConflictDoNothing();
  await lock(true);
});
afterEach(() => lock(false));

describe('an install whose units its provider adds', () => {
  it('says so in its settings', async () => {
    const body = (await (await send('GET', '/settings')).json()) as { unitsLocked: boolean };
    expect(body.unitsLocked).toBe(true);
  });

  it('refuses a new unit', async () => {
    const res = await send('POST', '/vehicles', { name: 'N', ident: '356789012345002' });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('units_locked');
  });

  it('refuses an import', async () => {
    const res = await send('POST', '/vehicles/import', { rows: [{ ident: 'x-1' }] });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('units_locked');
  });

  it('refuses a new device ID or protocol on a unit it has', async () => {
    const ident = await send('PATCH', '/vehicles/kept', { ident: '356789012345003' });
    expect(ident.status).toBe(403);
    expect(await code(ident)).toBe('units_locked');
    const protocol = await send('PATCH', '/vehicles/kept', { protocol: 'jt808' });
    expect(protocol.status).toBe(403);
  });

  it('still renames and removes its units', async () => {
    expect((await send('PATCH', '/vehicles/kept', { name: 'Renamed' })).status).toBe(200);
    expect((await send('DELETE', '/vehicles/kept')).status).toBe(200);
  });

  it('cannot lift the lock from settings', async () => {
    await send('PUT', '/settings', { unitsLocked: false });
    const [row] = await db.select().from(setting).where(eq(setting.key, 'unitsLocked'));
    expect(row?.value).toBe(true);
  });

  it('refuses an agent adding a unit', async () => {
    const answer = await WRITES.add_unit!.run({ name: 'A', ident: '356789012345004' }, CALLER);
    expect((answer.structuredContent as { code?: string }).code).toBe('units_locked');
  });

  it('refuses an agent a new device ID on a unit it has', async () => {
    const answer = await WRITES.update_unit!.run(
      { unitId: 'kept', ident: '356789012345006' },
      CALLER,
    );
    expect((answer.structuredContent as { code?: string }).code).toBe('units_locked');
  });

  it('lets an agent add a unit by its protocol, and fix its ID, once unlocked', async () => {
    await lock(false);
    // Over the wire the SDK keeps only the declared inputs; anything else is dropped unseen.
    expect(Object.keys(WRITES.add_unit!.input)).toContain('protocol');
    expect(Object.keys(WRITES.update_unit!.input)).toEqual(
      expect.arrayContaining(['ident', 'protocol']),
    );
    const short = await WRITES.add_unit!.run(
      { name: 'T', ident: '3567890123', protocol: 'teltonika' },
      CALLER,
    );
    expect((short.structuredContent as { error?: string }).error).toMatch(/IMEI/);
    await WRITES.add_unit!.run(
      { name: 'T', ident: '3567 8901 2345 007', protocol: 'teltonika' },
      CALLER,
    );
    const [made] = await db.select().from(vehicle).where(eq(vehicle.ident, '356789012345007'));
    expect(made).toMatchObject({ expectedProtocol: 'teltonika', cameraChannels: null });
    await WRITES.update_unit!.run({ unitId: made?.id, ident: '356789012345008' }, CALLER);
    const [fixed] = await db
      .select()
      .from(vehicle)
      .where(eq(vehicle.id, made?.id ?? ''));
    expect(fixed?.ident).toBe('356789012345008');
  });

  it('adds units again once unlocked', async () => {
    await lock(false);
    expect((await send('POST', '/vehicles', { name: 'Y', ident: '356789012345005' })).status).toBe(
      201,
    );
  });
});
