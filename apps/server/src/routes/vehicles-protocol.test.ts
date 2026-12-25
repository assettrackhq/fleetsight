// A unit added and changed by its protocol: the ID read for that protocol, and a changed ID that
// takes the unit's history with it.
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { dataUsage, event, organization, paramKeys, telemetry, vehicle } = await import(
  '../db/schema.js'
);
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { vehicles } = await import('./vehicles.js');
const { settings } = await import('./settings.js');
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

  it('stores a Streamax N9M DSNO uppercased with its leading zeros, and its channels', async () => {
    const res = await send('POST', '/vehicles', {
      name: 'N9',
      ident: '00d204c553',
      protocol: 'n9m',
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as Made;
    expect(made.ident).toBe('00D204C553');
    expect(made.cameraChannels).toBe(2);
    expect(made.expectedProtocol).toBe('n9m');
  });

  it('refuses a DSNO that is not 10 letters or digits', async () => {
    const res = await send('POST', '/vehicles', {
      name: 'N9',
      ident: '00D204C55',
      protocol: 'n9m',
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/DSNO/);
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

  it('stores a padded JT/T 808 ID without its protocol and refuses the bare form as a duplicate', async () => {
    const first = await send('POST', '/vehicles', { name: 'C3', ident: '02081107352' });
    expect(first.status).toBe(201);
    const made = (await first.json()) as Made;
    expect(made.ident).toBe('2081107352');
    expect(made.expectedProtocol).toBeNull();
    const second = await send('POST', '/vehicles', { name: 'C4', ident: '2081107352' });
    expect(second.status).toBe(409);
  });

  it('tells the installer the Teltonika and Streamax N9M ports', async () => {
    const body = (await (await app.request('/settings')).json()) as {
      camera: { teltonika: number; n9m: number };
    };
    expect(body.camera.teltonika).toBe(5027);
    expect(body.camera.n9m).toBe(8810);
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

  it('keeps the text of a new ID as typed when the unit has no protocol', async () => {
    const made = (await (
      await send('POST', '/vehicles', { name: 'H1', ident: 'HW-0007' })
    ).json()) as Made;
    expect(made.expectedProtocol).toBeNull();
    const res = await send('PATCH', `/vehicles/${made.id}`, { ident: '0012345678' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Made).ident).toBe('0012345678');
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

  it('claims what the device sent under its true ID once a mistyped one is fixed', async () => {
    const made = (await (
      await send('POST', '/vehicles', {
        name: 'R7',
        ident: '356789012340007',
        protocol: 'teltonika',
      })
    ).json()) as Made;
    const at = new Date(3_000);
    await db.insert(event).values({
      id: 'alarm-true-id',
      key: 'alarm-true-id',
      ident: '356789012340008',
      type: 'harsh_braking',
      occurredAt: at,
      receivedAt: at,
    });
    const res = await send('PATCH', `/vehicles/${made.id}`, { ident: '356789012340008' });
    expect(res.status).toBe(200);
    const [alarm] = await db.select().from(event).where(eq(event.key, 'alarm-true-id'));
    expect(alarm?.vehicleId).toBe(made.id);
  });

  it('takes an ID a removed unit left history under, adding its traffic up', async () => {
    const made = (await (
      await send('POST', '/vehicles', {
        name: 'R8',
        ident: '356789012340009',
        protocol: 'teltonika',
      })
    ).json()) as Made;
    for (const ident of ['356789012340009', '356789012340010']) {
      await db.insert(dataUsage).values({ ident, day: '2026-12-02', bytes: 100 });
      const [set] = await db
        .insert(paramKeys)
        .values({ ident, digest: 'same', keys: ['a'] })
        .returning({ id: paramKeys.id });
      if (ident === '356789012340009')
        await db.insert(telemetry).values({ ident, at: new Date(4_000), keysId: set!.id });
    }
    const res = await send('PATCH', `/vehicles/${made.id}`, { ident: '356789012340010' });
    expect(res.status).toBe(200);
    const used = await db.select().from(dataUsage).where(eq(dataUsage.ident, '356789012340010'));
    expect(used.map((u) => u.bytes)).toEqual([200]);
    const keys = await db.select().from(paramKeys).where(eq(paramKeys.ident, '356789012340010'));
    expect(keys).toHaveLength(1);
    const [moved] = await db
      .select()
      .from(telemetry)
      .where(eq(telemetry.at, new Date(4_000)));
    expect(moved?.keysId).toBe(keys[0]!.id);
  });

  it('refuses a unit added as a protocol it cannot be added with yet', async () => {
    const res = await send('POST', '/vehicles', { name: 'H', ident: 'HW1', protocol: 'howen' });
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

describe('an import that names each device’s protocol', () => {
  it('reads each ID for its protocol, as a unit added by hand is', async () => {
    const res = await send('POST', '/vehicles/import', {
      rows: [
        { ident: '000012345679', protocol: 'jt808' },
        { ident: '3567890123', protocol: 'teltonika' },
        { ident: '356789012340011', protocol: 'teltonika' },
        { ident: '00d204c554', protocol: 'n9m' },
      ],
    });
    expect(res.status).toBe(200);
    const { lines } = (await res.json()) as {
      lines: { ident: string; outcome: string; error: string | null }[];
    };
    expect(lines[0]).toMatchObject({ ident: '12345679', outcome: 'add' });
    expect(lines[1]?.error).toMatch(/IMEI/);
    expect(lines[3]).toMatchObject({ ident: '00D204C554', outcome: 'add' });
    const [tracker] = await db.select().from(vehicle).where(eq(vehicle.ident, '356789012340011'));
    expect(tracker).toMatchObject({ expectedProtocol: 'teltonika', cameraChannels: null });
    const [recorder] = await db.select().from(vehicle).where(eq(vehicle.ident, '00D204C554'));
    expect(recorder).toMatchObject({ expectedProtocol: 'n9m', cameraChannels: 2 });
  });
});

describe('the number of cameras', () => {
  const add = async (body: Record<string, unknown>) =>
    (await (await send('POST', '/vehicles', body)).json()) as Made;
  const change = async (id: string, body: Record<string, unknown>) =>
    (await (await send('PATCH', `/vehicles/${id}`, body)).json()) as Made;
  const row = async (id: string) =>
    (await db.select().from(vehicle).where(eq(vehicle.id, id)))[0]?.cameraChannels;

  it('stores 0 as no camera, for a new unit and a changed one', async () => {
    const made = await add({ name: 'C1', ident: '77000001', protocol: 'jt808', cameraChannels: 0 });
    expect(made.cameraChannels).toBeNull();
    expect(await row(made.id)).toBeNull();

    expect((await change(made.id, { cameraChannels: 3 })).cameraChannels).toBe(3);
    expect((await change(made.id, { cameraChannels: 0 })).cameraChannels).toBeNull();
    expect(await row(made.id)).toBeNull();
  });

  it('refuses a count it cannot hold, naming 0 to 16', async () => {
    for (const cameraChannels of [-1, 17, 1.5, '2']) {
      const res = await send('POST', '/vehicles', {
        name: 'C2',
        ident: '77000002',
        cameraChannels,
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(
        'channels must be a whole number from 0 to 16',
      );
    }
  });

  it('keeps 0 through a change that names the type the unit already has', async () => {
    const made = await add({ name: 'C3', ident: '77000003', protocol: 'jt808', cameraChannels: 0 });
    expect((await change(made.id, { protocol: 'jt808' })).cameraChannels).toBeNull();
    expect(
      (await change(made.id, { protocol: 'jt808', ident: '77000033' })).cameraChannels,
    ).toBeNull();
  });

  it('keeps 0 when one camera is swapped for another', async () => {
    const made = await add({ name: 'C4', ident: '77000004', protocol: 'jt808', cameraChannels: 0 });
    const swapped = await change(made.id, { protocol: 'n9m', ident: '00D204C777' });
    expect(swapped).toMatchObject({ expectedProtocol: 'n9m', cameraChannels: null });
  });

  it('gives a tracker no camera, whatever count is sent', async () => {
    const ident = '356789012340777';
    const made = await add({ name: 'C5', ident, protocol: 'teltonika', cameraChannels: 4 });
    expect(made.cameraChannels).toBeNull();
    expect((await change(made.id, { cameraChannels: 4 })).cameraChannels).toBeNull();
    const again = await change(made.id, { ident: '356789012340778', cameraChannels: 4 });
    expect(again.cameraChannels).toBeNull();
  });

  it('gives none to a unit whose device was heard speaking Teltonika', async () => {
    await db
      .insert(vehicle)
      .values({ id: 'heard', ident: '77000006', name: 'C6', protocol: 'teltonika' });
    await db.update(vehicle).set({ cameraChannels: null }).where(eq(vehicle.id, 'heard'));
    expect((await change('heard', { cameraChannels: 2 })).cameraChannels).toBeNull();
  });

  it('takes a count for the camera that replaces a tracker, before it dials in', async () => {
    await db.insert(vehicle).values({
      id: 'swapped',
      ident: '356789012340779',
      name: 'C7',
      protocol: 'teltonika',
      expectedProtocol: 'teltonika',
      cameraChannels: null,
    });
    const camera = await change('swapped', { protocol: 'jt808', ident: '77000007' });
    expect(camera.cameraChannels).toBe(2);
    expect((await change('swapped', { cameraChannels: 4 })).cameraChannels).toBe(4);
  });
});
