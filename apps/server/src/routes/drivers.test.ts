// The driver routes through buildApp(), so the drift check holds every answer to the contract: who
// may keep drivers, the idents and assignments, erasure, and who drove a trip on read.
import { ACTIONS, ALLOW, KEY_ACTIONS, MCP_TOOLS } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { audit, apiKey, driverGroupMember, interval, user, vehicle } = await import(
  '../db/schema.js'
);
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { createApiKey } = await import('../access/apikey.js');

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
await db
  .insert(user)
  .values([person('owner', 'owner'), person('operator', 'operator'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  { id: 'u-van', ident: 'u-van', name: 'Van' },
  { id: 'u-car', ident: 'u-car', name: 'Car' },
  { id: 'u-truck', ident: 'u-truck', name: 'Truck' },
]);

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
const asOperator = await signIn('operator');
const asViewer = await signIn('viewer');
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
const newDriver = async (name: string) =>
  json<{ id: string }>(call('POST', '/v1/drivers', asOperator, { name }));

it('keeps drivers for an owner or operator and none for a viewer', async () => {
  expect((await call('GET', '/v1/drivers', asViewer)).status).toBe(403);
  expect((await call('POST', '/v1/drivers', asViewer, { name: 'Anna' })).status).toBe(403);
  expect((await call('POST', '/v1/drivers', asOperator, { name: '  ' })).status).toBe(400);

  const made = await call('POST', '/v1/drivers', asOperator, {
    name: ' Anna Nowak ',
    employeeNumber: 'E-17',
    trackingSince: '2026-01-05',
  });
  expect(made.status).toBe(201);
  const anna = (await made.json()) as { id: string; name: string; status: string };
  expect(anna).toMatchObject({ name: 'Anna Nowak', status: 'active' });

  const found = await json<{ drivers: { driver: { id: string } }[]; total: number }>(
    call('GET', '/v1/drivers?q=nowak', asOwner),
  );
  expect(found.total).toBe(1);
  expect((await call('GET', '/v1/drivers?status=gone', asOwner)).status).toBe(400);

  const changed = await call('PATCH', `/v1/drivers/${anna.id}`, asOwner, { status: 'left' });
  expect(await changed.json()).toMatchObject({ status: 'left' });
  expect((await call('PATCH', `/v1/drivers/${anna.id}`, asOwner, {})).status).toBe(400);
  expect((await call('GET', '/v1/drivers/nobody', asOwner)).status).toBe(404);
  expect((await call('GET', `/v1/drivers/${anna.id}`, asOwner)).status).toBe(200);

  const actions = (await db.select({ action: audit.action, target: audit.target }).from(audit))
    .filter((row) => row.target === anna.id)
    .map((row) => row.action);
  expect(actions).toEqual(['drivers.create', 'drivers.update', 'drivers.open']);
});

it('keeps driver groups current, revisioned and restorable without exposing them to agents', async () => {
  const one = await newDriver('Group one');
  const two = await newDriver('Group two');
  const left = await newDriver('Group later left');
  const made = await call('POST', '/v1/driver-groups', asOperator, {
    name: 'Road crew',
    driverIds: [two.id, one.id, left.id],
  });
  expect(made.status).toBe(201);
  const group = (await made.json()) as {
    id: string;
    revision: number;
    driverIds: string[];
    deletedAt: string | null;
  };
  expect(group.revision).toBe(1);
  expect(group.driverIds).toHaveLength(3);
  expect(group.driverIds).toEqual(expect.arrayContaining([one.id, left.id, two.id]));
  expect((await call('GET', '/v1/driver-groups', asViewer)).status).toBe(403);
  expect(
    (
      await call('PATCH', `/v1/driver-groups/${group.id}`, asViewer, {
        revision: 1,
        name: 'No',
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call('POST', '/v1/driver-groups', asOwner, {
        name: ' road CREW ',
      })
    ).status,
  ).toBe(409);

  await call('PATCH', `/v1/drivers/${left.id}`, asOwner, { status: 'left' });
  const afterLeftGroup = await json<{ groups: (typeof group)[] }>(
    call('GET', '/v1/driver-groups', asOwner),
  );
  const afterLeft = afterLeftGroup.groups.find((one) => one.id === group.id) as typeof group;
  expect(afterLeft.driverIds).toEqual([one.id, two.id]);

  const updated = await call('PATCH', `/v1/driver-groups/${group.id}`, asOwner, {
    revision: 1,
    driverIds: [one.id],
  });
  expect(updated.status).toBe(200);
  expect((await json<{ revision: number }>(updated)).revision).toBe(2);
  const renamed = await call('PATCH', `/v1/driver-groups/${group.id}`, asOwner, {
    revision: 2,
    name: ' Late Shift ',
    driverIds: [one.id, two.id],
  });
  expect(renamed.status).toBe(200);
  expect((await json<{ revision: number }>(renamed)).revision).toBe(3);
  expect(
    (
      await call('PATCH', `/v1/driver-groups/${group.id}`, asOwner, {
        revision: 2,
        name: 'Stale',
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call('PATCH', `/v1/driver-groups/${group.id}`, asOwner, {
        revision: 3,
        driverIds: [left.id],
      })
    ).status,
  ).toBe(400);

  await call('POST', `/v1/drivers/${two.id}/erase`, asOwner);
  const filtered = await json<{
    total: number;
    drivers: { driver: { id: string }; groups: { id: string; deletedAt: string | null }[] }[];
  }>(call('GET', `/v1/drivers?groupId=${group.id}`, asOwner));
  expect(filtered.total).toBe(1);
  expect(filtered.drivers[0]).toMatchObject({
    driver: { id: one.id },
    groups: [{ id: group.id, deletedAt: null }],
  });
  expect((await call('GET', '/v1/drivers?groupId=missing', asOwner)).status).toBe(400);

  const deleted = await call('DELETE', `/v1/driver-groups/${group.id}`, asOwner, { revision: 3 });
  expect(deleted.status).toBe(200);
  const gone = (await deleted.json()) as typeof group;
  expect(gone.revision).toBe(4);
  expect(gone.deletedAt).not.toBeNull();
  const afterDeleted = await json<typeof filtered>(
    call('GET', `/v1/drivers?groupId=${group.id}`, asOwner),
  );
  expect(afterDeleted.drivers[0]?.groups[0]?.deletedAt).not.toBeNull();
  expect(
    (
      await call('PATCH', `/v1/driver-groups/${group.id}`, asOwner, {
        revision: 4,
        name: 'Still deleted',
      })
    ).status,
  ).toBe(409);

  const freed = await json<{ id: string }>(
    call('POST', '/v1/driver-groups', asOwner, { name: 'late shift' }),
  );
  expect(
    (await call('POST', `/v1/driver-groups/${group.id}/restore`, asOwner, { revision: 4 })).status,
  ).toBe(409);
  expect(
    (await call('DELETE', `/v1/driver-groups/${freed.id}`, asOwner, { revision: 1 })).status,
  ).toBe(200);
  const restored = await call('POST', `/v1/driver-groups/${group.id}/restore`, asOwner, {
    revision: 4,
  });
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({
    revision: 5,
    deletedAt: null,
    driverIds: [one.id],
  });
  const rows = await db
    .select({ driverId: driverGroupMember.driverId })
    .from(driverGroupMember)
    .where(eq(driverGroupMember.groupId, group.id));
  expect(rows.map((row) => row.driverId).sort()).toEqual([one.id, two.id, left.id].sort());

  const actions = (await db.select({ action: audit.action, target: audit.target }).from(audit))
    .filter((row) => [group.id, freed.id].includes(row.target))
    .map((row) => row.action);
  expect(actions).toEqual([
    'driver-groups.create',
    'driver-groups.update',
    'driver-groups.update',
    'driver-groups.delete',
    'driver-groups.create',
    'driver-groups.delete',
    'driver-groups.restore',
  ]);
});

it('leaves every agent table without a driver-group surface and refuses live or revoked keys', async () => {
  expect(ACTIONS.filter((action) => action.startsWith('drivers.'))).toEqual([
    'drivers.read',
    'drivers.write',
    'drivers.message',
  ]);
  expect(ALLOW['drivers.read']).toEqual(['owner', 'operator']);
  expect(ALLOW['drivers.write']).toEqual(['owner', 'operator']);
  expect(ALLOW['drivers.message']).toEqual(['owner', 'operator']);
  expect(KEY_ACTIONS).not.toContain('drivers.read');
  expect(KEY_ACTIONS).not.toContain('drivers.write');
  expect(KEY_ACTIONS).not.toContain('drivers.message');
  expect(MCP_TOOLS.some((tool) => tool.name.toLowerCase().includes('driver'))).toBe(false);
  expect(MCP_TOOLS.some((tool) => tool.action?.startsWith('drivers.'))).toBe(false);

  for (const revoked of [false, true]) {
    const key = await createApiKey({
      name: revoked ? 'Revoked drivers' : 'Live drivers',
      owner: { id: 'owner', name: 'Owner', role: 'owner' },
    });
    if (revoked)
      await db.update(apiKey).set({ revokedAt: new Date() }).where(eq(apiKey.id, key.row.id));
    const answer = await app.request('/v1/driver-groups', {
      headers: { authorization: `Bearer ${key.token}` },
    });
    expect(answer.status).toBe(401);
    expect(await answer.json()).toMatchObject({ error: expect.stringContaining('MCP at /v1/mcp') });
  }
});

it('lets one card name one driver at a time and keeps the ended one', async () => {
  const first = await newDriver('Card holder');
  const second = await newDriver('Next holder');
  const card = { kind: 'tacho_card', value: 'p10000012345601', issuingState: 'pl' };
  expect(
    (
      await call('POST', `/v1/drivers/${first.id}/idents`, asOperator, {
        ...card,
        issuingState: '',
      })
    ).status,
  ).toBe(400);
  const added = await call('POST', `/v1/drivers/${first.id}/idents`, asOperator, card);
  expect(added.status).toBe(201);
  const ident = (await added.json()) as { id: string; value: string; issuingState: string };
  expect(ident).toMatchObject({ value: 'P10000012345601', issuingState: 'PL' });

  const taken = await call('POST', `/v1/drivers/${second.id}/idents`, asOperator, card);
  expect(taken.status).toBe(400);

  const end = `/v1/drivers/${first.id}/idents/${ident.id}/end`;
  expect((await call('POST', end, asOperator)).status).toBe(200);
  expect((await call('POST', end, asOperator)).status).toBe(400);
  expect((await call('POST', `/v1/drivers/${second.id}/idents`, asOperator, card)).status).toBe(
    201,
  );

  const detail = await json<{ idents: { validTo: string | null }[] }>(
    call('GET', `/v1/drivers/${first.id}`, asOperator),
  );
  expect(detail.idents).toHaveLength(1);
  expect(detail.idents[0]?.validTo).not.toBeNull();

  const key = { kind: 'ibutton', value: '01A2B3C4', issuingState: 'PL' };
  expect((await call('POST', `/v1/drivers/${first.id}/idents`, asOperator, key)).status).toBe(400);
});

it('refuses manual assignments that overlap on the vehicle or the driver', async () => {
  const one = await newDriver('First shift');
  const two = await newDriver('Second shift');
  const span = {
    vehicleId: 'u-car',
    beganAt: '2026-03-01T06:00:00Z',
    endedAt: '2026-03-01T14:00:00Z',
  };
  const made = await call('POST', `/v1/drivers/${one.id}/assignments`, asOperator, span);
  expect(made.status).toBe(201);
  const shift = (await made.json()) as { id: string; vehicleName: string; source: string };
  expect(shift).toMatchObject({ vehicleName: 'Car', source: 'manual' });

  const clash = await call('POST', `/v1/drivers/${two.id}/assignments`, asOperator, {
    vehicleId: 'u-car',
    beganAt: '2026-03-01T13:00:00Z',
  });
  expect(clash.status).toBe(400);
  expect(((await clash.json()) as { error: string }).error).toContain('Car');
  const elsewhere = await call('POST', `/v1/drivers/${one.id}/assignments`, asOperator, {
    vehicleId: 'u-van',
    beganAt: '2026-03-01T10:00:00Z',
    endedAt: '2026-03-01T11:00:00Z',
  });
  expect(elsewhere.status).toBe(400);

  const handOver = await call('POST', `/v1/drivers/${two.id}/assignments`, asOperator, {
    vehicleId: 'u-car',
    beganAt: '2026-03-01T14:00:00Z',
  });
  expect(handOver.status).toBe(201);

  const path = `/v1/drivers/${one.id}/assignments/${shift.id}`;
  const later = await call('PATCH', path, asOperator, { endedAt: '2026-03-01T15:00:00Z' });
  expect(later.status).toBe(400);
  const earlier = await call('PATCH', path, asOperator, { endedAt: '2026-03-01T12:00:00Z' });
  expect(await earlier.json()).toMatchObject({ endedAt: '2026-03-01T12:00:00.000Z' });

  const list = await json<{ assignments: unknown[]; total: number }>(
    call('GET', `/v1/drivers/${one.id}/assignments`, asOwner),
  );
  expect(list.total).toBe(1);
  expect((await call('DELETE', path, asOperator)).status).toBe(200);
  expect((await call('DELETE', path, asOperator)).status).toBe(404);
});

it('reads an assignment time as the contract does, never as the server would guess', async () => {
  const driver = await newDriver('Odd times');
  const path = `/v1/drivers/${driver.id}/assignments`;
  for (const beganAt of ['2026-02-30T06:00:00Z', '2026-04-01 06:00', 'yesterday']) {
    const res = await call('POST', path, asOperator, { vehicleId: 'u-van', beganAt });
    expect(res.status).toBe(400);
  }
});

it('counts as current only an open assignment that has begun', async () => {
  const later = await newDriver('Starts next year');
  await call('POST', `/v1/drivers/${later.id}/assignments`, asOperator, {
    vehicleId: 'u-van',
    beganAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  });
  const before = await json<{ current: unknown }>(
    call('GET', `/v1/drivers/${later.id}`, asOperator),
  );
  expect(before.current).toBeNull();

  await db.insert(vehicle).values({ id: 'u-bus', ident: 'u-bus', name: 'Bus' });
  const now = await newDriver('Drives today');
  await call('POST', `/v1/drivers/${now.id}/assignments`, asOperator, {
    vehicleId: 'u-bus',
    beganAt: new Date(Date.now() - 3_600_000).toISOString(),
  });
  const after = await json<{ current: unknown }>(call('GET', `/v1/drivers/${now.id}`, asOperator));
  expect(after.current).toEqual({ vehicleId: 'u-bus', vehicleName: 'Bus' });
});

it('names who drove a trip on read, to those who may read drivers only', async () => {
  const anna = await newDriver('Trip driver');
  await call('POST', `/v1/drivers/${anna.id}/assignments`, asOperator, {
    vehicleId: 'u-van',
    beganAt: '2026-04-01T06:00:00Z',
    endedAt: '2026-04-01T12:00:00Z',
  });
  await db.insert(interval).values([
    {
      id: 'van-morning',
      vehicleId: 'u-van',
      type: 'trip',
      begin: new Date('2026-04-01T07:00:00Z'),
      end: new Date('2026-04-01T08:00:00Z'),
      metrics: {},
    },
    {
      id: 'van-evening',
      vehicleId: 'u-van',
      type: 'trip',
      begin: new Date('2026-04-01T18:00:00Z'),
      end: new Date('2026-04-01T19:00:00Z'),
      metrics: {},
    },
  ]);
  const path = '/v1/vehicles/u-van/trips?from=2026-04-01T00:00:00Z&to=2026-04-01T23:59:59Z';
  type Trips = { trips: { driver: { id: string; name: string } | null }[] };
  const seen = await json<Trips>(call('GET', path, asOperator));
  expect(seen.trips.map((trip) => trip.driver)).toEqual([
    { id: anna.id, name: 'Trip driver' },
    null,
  ]);
  const hidden = await json<Trips>(call('GET', path, asViewer));
  expect(hidden.trips.map((trip) => trip.driver)).toEqual([null, null]);

  await call('POST', `/v1/drivers/${anna.id}/erase`, asOwner);
  const after = await json<Trips>(call('GET', path, asOperator));
  expect(after.trips[0]?.driver).toEqual({ id: anna.id, name: 'Erased driver' });
});

it('erases a driver: blank details, no idents, the history kept', async () => {
  const gone = await newDriver('To be erased');
  await call('PATCH', `/v1/drivers/${gone.id}`, asOperator, { employeeNumber: 'E-99' });
  await call('POST', `/v1/drivers/${gone.id}/idents`, asOperator, { kind: 'rfid', value: 'TAG-1' });
  await call('POST', `/v1/drivers/${gone.id}/assignments`, asOperator, {
    vehicleId: 'u-van',
    beganAt: '2026-05-01T06:00:00Z',
    endedAt: '2026-05-01T07:00:00Z',
  });
  expect((await call('POST', `/v1/drivers/${gone.id}/erase`, asViewer)).status).toBe(403);
  const erased = await json<Record<string, unknown>>(
    call('POST', `/v1/drivers/${gone.id}/erase`, asOperator),
  );
  expect(erased).toMatchObject({ name: 'Erased driver', employeeNumber: null, status: 'left' });
  expect(erased.erasedAt).not.toBeNull();
  const again = await json<Record<string, unknown>>(
    call('POST', `/v1/drivers/${gone.id}/erase`, asOperator),
  );
  expect(again.erasedAt).toBe(erased.erasedAt);

  const detail = await json<{ idents: unknown[] }>(
    call('GET', `/v1/drivers/${gone.id}`, asOperator),
  );
  expect(detail.idents).toEqual([]);
  const history = await json<{ total: number }>(
    call('GET', `/v1/drivers/${gone.id}/assignments`, asOperator),
  );
  expect(history.total).toBe(1);
  expect((await call('PATCH', `/v1/drivers/${gone.id}`, asOperator, { name: 'Back' })).status).toBe(
    400,
  );
  expect(
    (
      await call('POST', `/v1/drivers/${gone.id}/idents`, asOperator, {
        kind: 'rfid',
        value: 'TAG-2',
      })
    ).status,
  ).toBe(400);
  // The tag is free again: erasure deleted the ident that held it.
  const other = await newDriver('Takes the tag');
  expect(
    (
      await call('POST', `/v1/drivers/${other.id}/idents`, asOperator, {
        kind: 'rfid',
        value: 'TAG-1',
      })
    ).status,
  ).toBe(201);
});

it('ends what an erased driver was driving, drops what was planned, and freezes the rest', async () => {
  const gone = await newDriver('Leaves mid-shift');
  const began = new Date(Date.now() - 3_600_000).toISOString();
  const open = await json<{ id: string }>(
    call('POST', `/v1/drivers/${gone.id}/assignments`, asOperator, {
      vehicleId: 'u-truck',
      beganAt: began,
    }),
  );
  await call('POST', `/v1/drivers/${gone.id}/assignments`, asOperator, {
    vehicleId: 'u-truck',
    beganAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  await call('POST', `/v1/drivers/${gone.id}/erase`, asOperator);

  type Page = { assignments: { id: string; endedAt: string | null }[] };
  const left = await json<Page>(call('GET', `/v1/drivers/${gone.id}/assignments`, asOperator));
  expect(left.assignments.map((one) => one.id)).toEqual([open.id]);
  expect(left.assignments[0]?.endedAt).not.toBeNull();
  const patched = await call('PATCH', `/v1/drivers/${gone.id}/assignments/${open.id}`, asOperator, {
    endedAt: null,
  });
  expect(patched.status).toBe(400);
});
