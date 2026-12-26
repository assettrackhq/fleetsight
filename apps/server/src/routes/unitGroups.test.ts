import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const { audit, event, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { scopeIds, setUnitInGroup } = await import('../domain/fleet/unitGroups.js');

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
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values([person('owner', 'owner'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  { id: 'v1', ident: 'c1', name: 'Van A' },
  { id: 'v2', ident: 'c2', name: 'Van B' },
  { id: 't1', ident: 'c3', name: 'Truck' },
]);
const at = new Date();
await db.insert(event).values(
  ['v1', 'v2', 't1'].map((id) => ({
    id: `e-${id}`,
    key: `e-${id}`,
    ident: `c-${id}`,
    vehicleId: id,
    type: 'sos',
    occurredAt: at,
    receivedAt: at,
  })),
);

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

const send = (cookie: string, method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

it('makes, renames, refills and drops a group, leaving a row for each write', async () => {
  const made = await send(asOwner, 'POST', '/v1/unit-groups', {
    name: ' Vans ',
    unitIds: ['v2', 'v1'],
  });
  expect(made.status).toBe(201);
  const vans = (await made.json()) as { id: string; name: string; unitIds: string[] };
  expect(vans.name).toBe('Vans');
  expect(vans.unitIds).toEqual(['v1', 'v2']);

  const renamed = await send(asOwner, 'PATCH', `/v1/unit-groups/${vans.id}`, { name: 'Small' });
  expect(((await renamed.json()) as { unitIds: string[] }).unitIds).toEqual(['v1', 'v2']);
  const refilled = await send(asOwner, 'PATCH', `/v1/unit-groups/${vans.id}`, { unitIds: ['t1'] });
  expect(await refilled.json()).toMatchObject({ name: 'Small', unitIds: ['t1'] });

  const listed = await send(asViewer, 'GET', '/v1/unit-groups');
  expect(((await listed.json()) as { groups: unknown[] }).groups).toHaveLength(1);

  expect((await send(asOwner, 'DELETE', `/v1/unit-groups/${vans.id}`)).status).toBe(200);
  expect((await send(asOwner, 'DELETE', `/v1/unit-groups/${vans.id}`)).status).toBe(404);
  expect(await db.select().from(vehicle)).toHaveLength(3);

  const actions = (await db.select().from(audit))
    .map((row) => row.action)
    .filter((action) => action.startsWith('unit-groups.'));
  expect(actions).toEqual([
    'unit-groups.create',
    'unit-groups.update',
    'unit-groups.update',
    'unit-groups.delete',
  ]);
});

it('refuses a taken name, a unit that is not here, a viewer and a group that is not there', async () => {
  await send(asOwner, 'POST', '/v1/unit-groups', { name: 'Trucks', unitIds: ['t1'] });
  const twice = await send(asOwner, 'POST', '/v1/unit-groups', { name: 'trucks' });
  expect(twice.status).toBe(400);
  const ghost = await send(asOwner, 'POST', '/v1/unit-groups', { name: 'Ghosts', unitIds: ['x'] });
  expect(await ghost.json()).toEqual({ error: 'no unit with id x' });
  expect((await send(asOwner, 'POST', '/v1/unit-groups', { name: '  ' })).status).toBe(400);
  expect((await send(asViewer, 'POST', '/v1/unit-groups', { name: 'Mine' })).status).toBe(403);
  expect((await send(asOwner, 'PATCH', '/v1/unit-groups/nope', { name: 'X' })).status).toBe(404);
});

it('adds and removes one unit without touching the members somebody else is changing', async () => {
  const made = await send(asOwner, 'POST', '/v1/unit-groups', { name: 'Shared', unitIds: ['v1'] });
  const { id } = (await made.json()) as { id: string };
  const one = (method: string, unitId: string, who = asOwner) =>
    send(who, method, `/v1/unit-groups/${id}/units/${unitId}`);
  const members = async () =>
    (
      (await (await send(asOwner, 'GET', '/v1/unit-groups')).json()) as {
        groups: { id: string; unitIds: string[] }[];
      }
    ).groups.find((group) => group.id === id)?.unitIds;

  const both = await Promise.all([one('PUT', 'v2'), one('PUT', 't1'), one('DELETE', 'v1')]);
  expect(both.map((res) => res.status)).toEqual([200, 200, 200]);
  expect(await members()).toEqual(['t1', 'v2']);

  const written = async () =>
    (await db.select().from(audit)).filter((row) => row.target === id).map((row) => row.detail);
  const before = await written();
  expect(before.some((detail) => JSON.stringify(detail).includes('removed'))).toBe(true);
  // Asked twice, it stands as it did and leaves no second row.
  expect((await one('PUT', 'v2')).status).toBe(200);
  expect((await one('DELETE', 'v1')).status).toBe(200);
  expect(await written()).toEqual(before);

  // A change whose record cannot be written is not kept, so asking again writes both.
  const unwritten = setUnitInGroup(id, 'v1', true, () => Promise.reject(new Error('disk full')));
  await expect(unwritten).rejects.toThrow('disk full');
  expect(await members()).toEqual(['t1', 'v2']);

  expect((await one('PUT', 'v1', asViewer)).status).toBe(403);
  expect((await one('PUT', 'ghost')).status).toBe(404);
  expect((await send(asOwner, 'PUT', '/v1/unit-groups/nope/units/v1')).status).toBe(404);
  expect(await members()).toEqual(['t1', 'v2']);
});

it('reads a scope as its units and its groups today: nothing is all, an empty group is none', async () => {
  const made = await send(asOwner, 'POST', '/v1/unit-groups', { name: 'Depot', unitIds: ['v1'] });
  const depot = (await made.json()) as { id: string };
  const empty = (await (
    await send(asOwner, 'POST', '/v1/unit-groups', { name: 'Empty' })
  ).json()) as {
    id: string;
  };

  expect(await scopeIds()).toBeUndefined();
  expect(await scopeIds([], ['gone'])).toBeUndefined();
  expect((await scopeIds(['t1'], [depot.id]))?.sort()).toEqual(['t1', 'v1']);
  expect(await scopeIds([], [empty.id])).toEqual([]);

  const ids = async (query: string) => {
    const res = await send(asOwner, 'GET', `/v1/events?${query}`);
    const page = (await res.json()) as { events: { event: { vehicleId: string } }[] };
    return page.events.map((one) => one.event.vehicleId).sort();
  };
  expect(await ids(`groups=${depot.id}`)).toEqual(['v1']);
  expect(await ids(`groups=${depot.id}&units=v2`)).toEqual(['v1', 'v2']);
  expect(await ids(`groups=${empty.id}`)).toEqual([]);
  expect(await ids('')).toEqual(['t1', 'v1', 'v2']);

  /// The group follows its members: a unit added after the screen was saved is in the next run.
  await send(asOwner, 'PATCH', `/v1/unit-groups/${depot.id}`, { unitIds: ['v1', 'v2'] });
  const day = at.toISOString().slice(0, 10);
  const run = await send(asOwner, 'POST', '/v1/dashboards/run', {
    groupIds: [depot.id],
    from: day,
    to: day,
    definition: {
      widgets: [
        {
          layout: { x: 0, y: 0, w: 6, h: 4 },
          query: {
            source: 'events',
            window: { from: day, to: day },
            metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
          },
          view: { kind: 'number', field: 'events' },
        },
      ],
    },
  });
  const ran = (await run.json()) as { widgets: { answer: { rows: { events: number }[] } }[] };
  expect(ran.widgets[0]?.answer.rows[0]?.events).toBe(2);
});
