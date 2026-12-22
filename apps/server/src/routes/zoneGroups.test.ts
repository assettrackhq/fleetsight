// Zone groups through buildApp(), held to the contract: a group is made, refilled and dropped, a
// zone joins groups from its own body, a line zone counts the units along its route, and every
// write leaves an audit row.
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const { audit, user } = await import('../db/schema.js');
const { zoneNamesAt } = await import('../domain/zones/index.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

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
/// One spot 10 m off the road's first leg, one a kilometre away from it.
const near = { lat: 59.30009, lon: 18.005 };
const far = { lat: 59.31, lon: 18.005 };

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
const send = async (cookie: string, method: string, path: string, body?: unknown) => {
  const res = await app.request(path, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};

const road = {
  name: 'E4',
  colour: '#336699',
  shape: {
    kind: 'line',
    points: [
      { lat: 59.3, lon: 18.0 },
      { lat: 59.3, lon: 18.01 },
      { lat: 59.305, lon: 18.02 },
    ],
    widthM: 30,
  },
};

it('makes, refills and drops a group, and a zone joins groups from its own body', async () => {
  const made = await send(asOwner, 'POST', '/v1/zone-groups', { name: ' Roads ' });
  expect(made.status).toBe(201);
  const roads = made.json as { id: string; name: string; zoneIds: string[] };
  expect(roads).toMatchObject({ name: 'Roads', zoneIds: [] });
  expect((await send(asOwner, 'POST', '/v1/zone-groups', { name: 'roads' })).status).toBe(400);
  expect((await send(asViewer, 'POST', '/v1/zone-groups', { name: 'Mine' })).status).toBe(403);

  const zone = await send(asOwner, 'POST', '/v1/zones', { ...road, zoneGroups: [roads.id] });
  expect(zone.status).toBe(201);
  expect(zone.json).toMatchObject({ shape: road.shape, unitGroups: [], zoneGroups: [roads.id] });
  /// 10 m off the route is inside a 30 m road; a kilometre off is not.
  expect(await zoneNamesAt('v1', [near, far])).toEqual(['E4', null]);
  const id = String(zone.json.id);
  expect(
    (await send(asOwner, 'POST', '/v1/zones', { ...road, zoneGroups: ['nope'] })).json.error,
  ).toBe('no zone group with id nope');

  const listed = await send(asViewer, 'GET', '/v1/zone-groups');
  expect(listed.json.groups).toMatchObject([{ id: roads.id, zoneIds: [id] }]);

  const emptied = await send(asOwner, 'PATCH', `/v1/zone-groups/${roads.id}`, { zoneIds: [] });
  expect(emptied.json.zoneIds).toEqual([]);
  expect((await send(asOwner, 'GET', `/v1/zones/${id}`)).json.zoneGroups).toEqual([]);
  const refilled = await send(asOwner, 'PATCH', `/v1/zone-groups/${roads.id}`, {
    name: 'Main roads',
    zoneIds: [id],
  });
  expect(refilled.json).toMatchObject({ name: 'Main roads', zoneIds: [id] });
  expect(
    (await send(asOwner, 'PATCH', `/v1/zone-groups/${roads.id}`, { zoneIds: ['nope'] })).status,
  ).toBe(400);
  expect((await send(asOwner, 'PATCH', '/v1/zone-groups/nope', { name: 'X' })).status).toBe(404);

  /// A replace that names no groups takes the zone out of them, as a whole replace does.
  expect((await send(asOwner, 'PUT', `/v1/zones/${id}`, road)).json.zoneGroups).toEqual([]);
  await send(asOwner, 'PUT', `/v1/zones/${id}`, { ...road, zoneGroups: [roads.id] });

  expect((await send(asOwner, 'DELETE', `/v1/zone-groups/${roads.id}`)).json).toEqual({ ok: true });
  expect((await send(asOwner, 'DELETE', `/v1/zone-groups/${roads.id}`)).status).toBe(404);
  /// The zone stays, in no group now.
  expect((await send(asOwner, 'GET', `/v1/zones/${id}`)).json.zoneGroups).toEqual([]);

  const again = await send(asOwner, 'POST', '/v1/zone-groups', { name: 'Again', zoneIds: [id] });
  await send(asOwner, 'DELETE', `/v1/zones/${id}`);
  /// A zone that goes leaves every group it was in.
  expect((await send(asOwner, 'GET', '/v1/zone-groups')).json.groups).toMatchObject([
    { id: again.json.id, zoneIds: [] },
  ]);

  const actions = (await db.select().from(audit))
    .map((row) => row.action)
    .filter((one) => one.startsWith('zone-groups.'));
  expect(actions).toEqual([
    'zone-groups.create',
    'zone-groups.update',
    'zone-groups.update',
    'zone-groups.delete',
    'zone-groups.create',
  ]);
});
