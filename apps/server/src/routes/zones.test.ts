// The zone routes through buildApp(), so the drift check holds every answer to the contract: who may
// draw, what a refusal says, and the audit row every write leaves.
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { audit, calcState, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { limits } = await import('../config/limits.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values([person('owner', 'owner'), person('viewer', 'viewer')]);

const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('owner');
const asViewer = await signIn('viewer');
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const depot = {
  name: 'Depot',
  colour: '#336699',
  shape: { kind: 'circle', lat: 59.34, lon: 18.06, radiusM: 150 },
};

it('draws, reads, replaces and drops a zone, auditing each write', async () => {
  const made = await call('POST', '/v1/zones', asOwner, depot);
  expect(made.status).toBe(201);
  const zone = (await made.json()) as { id: string; unitsInside: number };
  expect(zone.unitsInside).toBe(0);

  const list = (await (await call('GET', '/v1/zones', asViewer)).json()) as { zones: unknown[] };
  expect(list.zones).toHaveLength(1);
  expect((await call('GET', `/v1/zones/${zone.id}`, asViewer)).status).toBe(200);

  const square = [
    { lat: 59, lon: 18 },
    { lat: 59, lon: 18.01 },
    { lat: 59.01, lon: 18.01 },
    { lat: 59.01, lon: 18 },
  ];
  const hole = [
    { lat: 59.004, lon: 18.004 },
    { lat: 59.004, lon: 18.006 },
    { lat: 59.006, lon: 18.006 },
  ];
  const apart = square.map(({ lat, lon }) => ({ lat: lat + 1, lon }));
  /// Two parts, the first with a hole, come back as they were sent.
  const shape = {
    kind: 'polygon',
    parts: [
      { points: square, holes: [hole] },
      { points: apart, holes: [] },
    ],
  };
  const put = await call('PUT', `/v1/zones/${zone.id}`, asOwner, { ...depot, shape });
  expect(put.status).toBe(200);
  expect(((await put.json()) as { shape: unknown }).shape).toEqual(shape);
  const read = (await (await call('GET', `/v1/zones/${zone.id}`, asViewer)).json()) as {
    shape: unknown;
  };
  expect(read.shape).toEqual(shape);

  const visits = await call(
    'GET',
    `/v1/zones/${zone.id}/visits?from=2026-01-01T00:00:00Z`,
    asViewer,
  );
  expect(await visits.json()).toEqual({ visits: [], total: 0, page: 1, pageSize: 100 });
  expect((await call('GET', `/v1/zones/${zone.id}/visits?from=soon`, asViewer)).status).toBe(400);

  expect((await call('DELETE', `/v1/zones/${zone.id}`, asOwner)).status).toBe(200);
  expect((await call('GET', `/v1/zones/${zone.id}`, asViewer)).status).toBe(404);
  expect((await call('GET', `/v1/zones/${zone.id}/visits`, asViewer)).status).toBe(404);

  const rows = await db.select({ action: audit.action }).from(audit);
  expect(rows.map((row) => row.action).filter((a) => a.startsWith('zones.'))).toEqual([
    'zones.create',
    'zones.replace',
    'zones.delete',
  ]);
});

it('lets only whoever may draw a zone write one', async () => {
  expect((await call('POST', '/v1/zones', asViewer, depot)).status).toBe(403);
  expect((await call('POST', '/v1/zones', '', depot)).status).toBe(401);
  expect((await call('PUT', '/v1/zones/none', asOwner, depot)).status).toBe(404);
  expect((await call('DELETE', '/v1/zones/none', asOwner)).status).toBe(404);
});

it('refuses a polygon past the install limit, saying the limit, rather than cutting it', async () => {
  const n = limits.zones.points + 1;
  const points = Array.from({ length: n }, (_, i) => ({
    lat: 59 + Math.sin((i / n) * 2 * Math.PI) / 10,
    lon: 18 + Math.cos((i / n) * 2 * Math.PI) / 10,
  }));
  const res = await call('POST', '/v1/zones', asOwner, {
    ...depot,
    shape: { kind: 'polygon', parts: [{ points, holes: [] }] },
  });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: `a polygon may have at most ${limits.zones.points} points, outlines and holes together; this one has ${n}`,
  });
  expect((await call('POST', '/v1/zones', asOwner, { ...depot, colour: 'blue' })).status).toBe(400);
});

it('names on each unit the zones it has a visit open in, by name, leaving out a zone that went', async () => {
  const here = { lat: 59.34, lon: 18.06, lastSeenAt: new Date() };
  await db.insert(vehicle).values([
    { id: 'u-van', ident: 'u-van', name: 'Van', ...here },
    { id: 'u-car', ident: 'u-car', name: 'Car', ...here },
    { id: 'u-new', ident: 'u-new', name: 'New', lat: 59.34, lon: 18.06 },
  ]);
  const made = async (name: string) =>
    (
      (await (await call('POST', '/v1/zones', asOwner, { ...depot, name })).json()) as {
        id: string;
      }
    ).id;
  const [yard, all] = [await made('Yard'), await made('Depot')];
  const open = (unitId: string, zoneIds: string[]) =>
    db.insert(calcState).values({
      deviceKey: unitId,
      name: 'interval:geofence-visit',
      state: Object.fromEntries(
        zoneIds.map((id) => [id, { openedAt: here.lastSeenAt.toISOString() }]),
      ),
    });
  await open('u-van', [yard, all]);
  await open('u-car', [all, 'gone']);

  const chip = (id: string, name: string) => ({ id, name, colour: depot.colour });
  const list = (await (await call('GET', '/v1/vehicles', asViewer)).json()) as {
    vehicles: { id: string; zones: unknown }[];
  };
  expect(Object.fromEntries(list.vehicles.map((one) => [one.id, one.zones]))).toEqual({
    'u-van': [chip(all, 'Depot'), chip(yard, 'Yard')],
    'u-car': [chip(all, 'Depot')],
    'u-new': [],
  });
  const one = (await (await call('GET', '/v1/vehicles/u-car', asViewer)).json()) as {
    zones: unknown;
  };
  expect(one.zones).toEqual([chip(all, 'Depot')]);
  const zones = (await (await call('GET', '/v1/zones', asViewer)).json()) as {
    zones: { name: string; unitsInside: number }[];
  };
  expect(zones.zones.map((z) => [z.name, z.unitsInside])).toEqual([
    ['Depot', 2],
    ['Yard', 1],
  ]);
});
