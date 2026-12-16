// A unit added and changed by its protocol: the ID read for that protocol, and a changed ID that
// takes the unit's history with it.
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { dataUsage, organization, telemetry, vehicle } = await import('../db/schema.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { vehicles } = await import('./vehicles.js');
const { settings } = await import('./settings.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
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
app.route('/vehicles', vehicles);
app.route('/settings', settings);

const send = (method: string, path: string, body: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

type Made = { id: string; ident: string; cameraChannels: number | null; expectedProtocol: string };

describe('a unit added by its protocol', () => {
  it('stores a Teltonika IMEI as 15 digits, with no camera', async () => {
    const res = await send('POST', '/vehicles', {
      name: 'T1',
      ident: '3567 8901 2345 678',
      protocol: 'teltonika',
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as Made;
    expect(made.ident).toBe('356789012345678');
    expect(made.cameraChannels).toBeNull();
    expect(made.expectedProtocol).toBe('teltonika');
  });

  it('refuses an IMEI of the wrong length and names the field', async () => {
    const res = await send('POST', '/vehicles', {
      name: 'T2',
      ident: '3567890123',
      protocol: 'teltonika',
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/IMEI/);
  });

  it('takes a terminal ID typed with leading zeros as the same camera without them', async () => {
    const first = await send('POST', '/vehicles', {
      name: 'C1',
      ident: '0012345678',
      protocol: 'jt808',
    });
    expect(first.status).toBe(201);
    expect(((await first.json()) as Made).ident).toBe('12345678');
    const second = await send('POST', '/vehicles', {
      name: 'C2',
      ident: '12345678',
      protocol: 'jt808',
    });
    expect(second.status).toBe(409);
  });

  it('keeps today’s rules for a unit added without a protocol', async () => {
    const res = await send('POST', '/vehicles', { name: 'Old', ident: 'abc-1' });
    expect(res.status).toBe(201);
    expect(((await res.json()) as Made).expectedProtocol).toBeNull();
  });

  it('tells the installer the Teltonika port', async () => {
    const body = (await (await app.request('/settings')).json()) as {
      camera: { teltonika: number };
    };
    expect(body.camera.teltonika).toBe(5027);
  });
});

describe('a unit whose ID changes', () => {
  it('takes its track and its traffic to the new ID', async () => {
    const made = (await (
      await send('POST', '/vehicles', {
        name: 'R1',
        ident: '356789012340001',
        protocol: 'teltonika',
      })
    ).json()) as Made;
    await db.insert(telemetry).values({ ident: '356789012340001', at: new Date(1_000) });
    await db.insert(dataUsage).values({ ident: '356789012340001', day: '2026-12-01', bytes: 500 });

    const res = await send('PATCH', `/vehicles/${made.id}`, { ident: '356789012340002' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Made).ident).toBe('356789012340002');

    const track = await db.select().from(telemetry).where(eq(telemetry.ident, '356789012340002'));
    const used = await db.select().from(dataUsage).where(eq(dataUsage.ident, '356789012340002'));
    const left = await db.select().from(telemetry).where(eq(telemetry.ident, '356789012340001'));
    expect(track).toHaveLength(1);
    expect(used[0]?.bytes).toBe(500);
    expect(left).toHaveLength(0);
  });

  it('refuses an ID another organisation’s unit holds, and moves nothing', async () => {
    await acrossOrgs(() =>
      db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing(),
    );
    await withOrg('other', () =>
      db.insert(vehicle).values({ id: 'o-1', ident: '356789012349999', name: 'Theirs' }),
    );
    const made = (await (
      await send('POST', '/vehicles', {
        name: 'R2',
        ident: '356789012340003',
        protocol: 'teltonika',
      })
    ).json()) as Made;
    await db.insert(telemetry).values({ ident: '356789012340003', at: new Date(2_000) });

    const res = await send('PATCH', `/vehicles/${made.id}`, { ident: '356789012349999' });
    expect(res.status).toBe(409);
    const kept = await db.select().from(telemetry).where(eq(telemetry.ident, '356789012340003'));
    expect(kept).toHaveLength(1);
  });

  it('checks a new ID against the unit’s protocol', async () => {
    const made = (await (
      await send('POST', '/vehicles', {
        name: 'R3',
        ident: '356789012340004',
        protocol: 'teltonika',
      })
    ).json()) as Made;
    const res = await send('PATCH', `/vehicles/${made.id}`, { ident: '1234' });
    expect(res.status).toBe(400);
  });

  it('gives a tracker made a camera two channels, as a new camera gets', async () => {
    const made = (await (
      await send('POST', '/vehicles', {
        name: 'R5',
        ident: '356789012340006',
        protocol: 'teltonika',
      })
    ).json()) as Made;
    const res = await send('PATCH', `/vehicles/${made.id}`, { protocol: 'jt808' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Made).cameraChannels).toBe(2);
  });

  it('changes what the unit was added as, and its channels with it', async () => {
    const made = (await (
      await send('POST', '/vehicles', { name: 'R4', ident: '22334455', protocol: 'jt808' })
    ).json()) as Made;
    const res = await send('PATCH', `/vehicles/${made.id}`, {
      protocol: 'teltonika',
      ident: '356789012340005',
    });
    expect(res.status).toBe(200);
    const changed = (await res.json()) as Made;
    expect(changed.expectedProtocol).toBe('teltonika');
    expect(changed.cameraChannels).toBeNull();
  });
});
