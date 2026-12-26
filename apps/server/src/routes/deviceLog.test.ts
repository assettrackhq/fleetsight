// A camera's device log from the gateway's batch to the unit's page, and the reach check proxied to
// the gateway. Through buildApp, so every answer is held to the contract.
import type { IngestBatch } from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { deviceLog, organization, recording, telemetry, user, vehicle } = await import(
  '../db/schema.js'
);
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { ingestBatch } = await import('../domain/ingest/index.js');
const { startRecording } = await import('../domain/media/index.js');
const { pendingReplays } = await import('../adapters/engine/index.js');
const { env } = await import('../config/env.js');

const PASSWORD = 'a password long enough';
const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: await hashPassword(PASSWORD),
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
await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van Alpha' });
await acrossOrgs(() => db.insert(organization).values({ id: 'beta', name: 'Beta' }));
await withOrg('beta', () =>
  db.insert(vehicle).values({ id: 'veh-beta', ident: 'cam-beta', name: 'Not yours' }),
);

const app = buildApp(deps());
const signedIn = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: owner.email, password: PASSWORD }),
});
const cookie = signedIn.headers.get('set-cookie') ?? '';
const get = (path: string) => app.request(path, { headers: { cookie } });
const post = (path: string) => app.request(path, { method: 'POST', headers: { cookie } });

const T = Date.UTC(2026, 11, 1, 8, 0, 0);
const at = (minute: number) => new Date(T + minute * 60_000).toISOString();

it('stores the log of a known camera, skips an unknown one, clamps the future and drops a stranger', async () => {
  const batch = {
    gateway: 'gw-1',
    sentAt: at(10),
    log: [
      { ident: 'cam-1', at: at(0), event: 'session.opened' },
      { ident: 'cam-1', at: at(1), event: 'command.sent', command: '0x8106' },
      {
        ident: 'cam-1',
        at: at(2),
        event: 'command.answered',
        command: '0x8106',
        rttMs: 420,
        detail: 'ok',
      },
      { ident: 'cam-1', at: at(3), event: 'session.closed', reason: 'idle_timeout' },
      { ident: 'cam-1', at: '2999-01-01T00:00:00Z', event: 'session.opened' },
      { ident: 'cam-1', at: at(4), event: 'session.dreamt' },
      { ident: 'cam-nobody', at: at(0), event: 'session.opened' },
    ],
  } as IngestBatch;
  await ingestBatch(batch);
  // Redelivered: nothing twice.
  await ingestBatch({ ...batch, log: batch.log?.filter((l) => l.at < at(10)) });

  const rows = await db.select().from(deviceLog);
  expect(rows).toHaveLength(5);
  expect(rows.every((r) => r.vehicleId === 'veh-1')).toBe(true);
  const future = rows.find((r) => r.at.getTime() > T + 10 * 60_000);
  expect(future?.at.getTime()).toBeLessThanOrEqual(Date.now());
});

it('learns the protocol from a session.opened and drops the channels of a Teltonika tracker', async () => {
  await db.insert(vehicle).values([
    { id: 'veh-teltonika', ident: 'cam-teltonika', name: 'Tracker' },
    { id: 'veh-jt808', ident: 'cam-jt808', name: 'Camera' },
  ]);
  await db.insert(telemetry).values(
    ['cam-teltonika', 'cam-jt808'].map((ident) => ({
      ident,
      at: new Date(at(10)),
      lat: 59,
      lon: 18,
      valid: true,
    })),
  );
  const ended = (await startRecording('veh-teltonika', 'u-owner'))!;
  const kept = (await startRecording('veh-jt808', 'u-owner'))!;
  const batch: IngestBatch = {
    gateway: 'gw-1',
    sentAt: at(30),
    log: [
      { ident: 'cam-teltonika', at: at(20), event: 'session.opened', protocol: 'teltonika' },
      { ident: 'cam-jt808', at: at(20), event: 'session.opened', protocol: 'jt808' },
    ],
  };
  await ingestBatch(batch);
  /// Each took its protocol's sensors, so its whole history is recomputed with them.
  const asked = await pendingReplays(['veh-teltonika', 'veh-jt808']);
  expect([...asked].map(([id, p]) => [id, Date.parse(p.from)]).sort()).toEqual([
    ['veh-jt808', 0],
    ['veh-teltonika', 0],
  ]);

  const rows = await db.select().from(vehicle);
  const teltonika = rows.find((row) => row.id === 'veh-teltonika');
  const jt808 = rows.find((row) => row.id === 'veh-jt808');
  expect(teltonika?.protocol).toBe('teltonika');
  expect(teltonika?.cameraChannels).toBeNull();
  expect(jt808?.protocol).toBe('jt808');
  expect(jt808?.cameraChannels).toBe(2);
  const recordings = await db.select().from(recording);
  expect(recordings.find((row) => row.id === ended.id)?.endedAt).toBeInstanceOf(Date);
  expect(recordings.find((row) => row.id === kept.id)?.endedAt).toBeNull();
});

it('reads the log newest first, a page at a time', async () => {
  const first = await get('/v1/vehicles/veh-1/log?pageSize=2');
  expect(first.status).toBe(200);
  const page = (await first.json()) as {
    entries: { event: string; reason: string | null; rttMs: number | null }[];
    total: number;
  };
  expect(page.total).toBe(5);
  expect(page.entries.map((e) => e.event)).toEqual(['session.opened', 'session.closed']);
  expect(page.entries[1]?.reason).toBe('idle_timeout');

  const third = (await (await get('/v1/vehicles/veh-1/log?pageSize=2&page=3')).json()) as {
    entries: { event: string }[];
  };
  expect(third.entries.map((e) => e.event)).toEqual(['session.opened']);
});

it("answers 404 for a unit nobody has and for another organisation's", async () => {
  expect((await get('/v1/vehicles/nope/log')).status).toBe(404);
  expect((await get('/v1/vehicles/veh-beta/log')).status).toBe(404);
  expect((await post('/v1/vehicles/veh-beta/reach')).status).toBe(404);
});

const asked: string[] = [];
let gateway: () => Response | null = () => null;
global.fetch = (async (input: Parameters<typeof fetch>[0]) => {
  asked.push(String(input));
  const answer = gateway();
  if (!answer) throw new TypeError('fetch failed');
  return answer;
}) as typeof fetch;

const reach = async () => (await post('/v1/vehicles/veh-1/reach')).json();

it("passes the gateway's answer on, and says why when the question never reached the camera", async () => {
  gateway = () => Response.json({ state: 'answered', rttMs: 410, heartbeatSeconds: 30 });
  expect(await reach()).toEqual({ state: 'answered', rttMs: 410, heartbeatSeconds: 30 });
  expect(asked.at(-1)).toBe('http://gateway.test/v1/devices/cam-1/reach');

  gateway = () => Response.json({ state: 'not_connected' });
  expect(await reach()).toEqual({ state: 'not_connected', rttMs: null, heartbeatSeconds: null });

  gateway = () =>
    Response.json({ error: 'device not connected', code: 'not_connected' }, { status: 409 });
  expect(await reach()).toMatchObject({ state: 'not_connected' });

  gateway = () => null;
  expect(await reach()).toMatchObject({ state: 'unreachable', rttMs: null });

  gateway = () => Response.json({ state: 'confused' });
  expect((await post('/v1/vehicles/veh-1/reach')).status).toBe(502);

  const url = env.gatewayUrl;
  (env as { gatewayUrl: string }).gatewayUrl = '';
  try {
    expect(await reach()).toMatchObject({ state: 'no_gateway' });
  } finally {
    (env as { gatewayUrl: string }).gatewayUrl = url;
  }
});
