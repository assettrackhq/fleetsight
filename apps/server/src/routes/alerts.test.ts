// The alert routes through buildApp(), so the drift check holds every answer to the contract: who
// may read and write, what a refusal says, the audit row every write leaves, and the firings list.

import type { AlertAction } from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const {
  alert,
  alertAction,
  alertFiring,
  audit,
  driver,
  driverGroup,
  sensor,
  unitGroup,
  user,
  vehicle,
} = await import('../db/schema.js');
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
  { id: 'van', ident: 'cam-van', name: 'Van' },
  { id: 'bus', ident: 'cam-bus', name: 'Bus' },
]);
await db.insert(unitGroup).values({ id: 'grp', name: 'Buses' });
await db.insert(sensor).values({
  vehicleId: 'bus',
  id: 's-door',
  position: 0,
  name: 'Door',
  type: 'customDigital',
  formula: 'in1',
  icon: 'power',
});
await db.insert(driver).values({ id: 'driver-1', name: 'Driver One' });
await db.insert(driverGroup).values({ id: 'night-drivers', name: 'Night drivers' });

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
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

const speeding = {
  name: 'Speeding',
  level: 'high',
  trigger: { kind: 'speed', test: 'above', above: 90 },
  timing: { forAtLeastS: 30 },
  edges: ['start', 'end'],
  actions: [
    { kind: 'task', assignee: 'operator', note: '{unit} at {speed}' },
    { kind: 'popup', to: { userIds: [], roles: ['operator'], groupPeople: false } },
  ],
};

it('accepts only supported driver-scoped triggers and requires drivers.read', async () => {
  const units = { unitIds: ['van'], groupIds: [], driverGroupIds: ['night-drivers'] };
  const made = await call('POST', '/v1/alerts', asOwner, { ...speeding, units });
  expect(made.status).toBe(201);
  expect(((await made.json()) as { units: object }).units).toEqual(units);
  const sensor = await call('POST', '/v1/alerts', asOwner, {
    ...speeding,
    units: { unitIds: ['bus'], groupIds: [], driverGroupIds: ['night-drivers'] },
    trigger: { kind: 'sensor', sensor: 'Door', test: 'on' },
  });
  expect(sensor.status, JSON.stringify(await sensor.clone().json())).toBe(201);
  const viewer = await call('POST', '/v1/alerts', asViewer, { ...speeding, units });
  expect(viewer.status).toBe(403);
  expect(await errorOf(viewer)).toBe('not allowed: alerts.write');
  const unsupported = await call('POST', '/v1/alerts', asOwner, {
    ...speeding,
    units,
    trigger: { kind: 'idle' },
  });
  expect(unsupported.status).toBe(400);
  const all = (await (await call('GET', '/v1/alerts', asOwner)).json()) as {
    alerts: { id: string }[];
  };
  for (const one of all.alerts) await call('DELETE', `/v1/alerts/${one.id}`, asOwner);
});

it('makes, reads, replaces and drops an alert, auditing each write', async () => {
  const made = await call('POST', '/v1/alerts', asOwner, speeding);
  expect(made.status).toBe(201);
  const alert = (await made.json()) as Record<string, unknown> & { id: string };
  expect(alert).toMatchObject({
    enabled: true,
    units: { unitIds: [], groupIds: [] },
    filters: [],
    timing: { forAtLeastS: 30, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
    lastFiredAt: null,
    createdBy: 'owner',
    createdByName: 'owner',
  });
  /// The engine names the alert's calculator `alert-<id>`, which takes lowercase only.
  expect(`alert-${alert.id}`).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  expect(`alert-${alert.id}`.length).toBeLessThanOrEqual(64);

  const listed = (await (await call('GET', '/v1/alerts', asViewer)).json()) as {
    alerts: { id: string }[];
  };
  expect(listed.alerts.map((one) => one.id)).toEqual([alert.id]);
  expect((await call('GET', `/v1/alerts/${alert.id}`, asViewer)).status).toBe(200);

  const put = await call('PUT', `/v1/alerts/${alert.id}`, asOwner, {
    ...speeding,
    enabled: false,
    units: { unitIds: ['van'], groupIds: ['grp'] },
  });
  expect(put.status).toBe(200);
  expect(await put.json()).toMatchObject({
    id: alert.id,
    enabled: false,
    units: { unitIds: ['van'], groupIds: ['grp'] },
  });
  expect((await call('PUT', '/v1/alerts/nope', asOwner, speeding)).status).toBe(404);

  expect((await call('DELETE', `/v1/alerts/${alert.id}`, asOwner)).status).toBe(200);
  expect((await call('GET', `/v1/alerts/${alert.id}`, asOwner)).status).toBe(404);
  expect((await call('DELETE', `/v1/alerts/${alert.id}`, asOwner)).status).toBe(404);

  const rows = await db.select({ action: audit.action, target: audit.target }).from(audit);
  expect(rows.filter((row) => row.target === alert.id).map((row) => row.action)).toEqual([
    'alerts.create',
    'alerts.replace',
    'alerts.delete',
  ]);
});

it('lets every role read and only an owner write', async () => {
  for (const cookie of [asOperator, asViewer]) {
    expect((await call('GET', '/v1/alerts', cookie)).status).toBe(200);
    expect((await call('GET', '/v1/firings', cookie)).status).toBe(200);
    const refused = await call('POST', '/v1/alerts', cookie, speeding);
    expect(refused.status).toBe(403);
    expect(await errorOf(refused)).toContain('alerts.write');
  }
  expect((await call('GET', '/v1/alerts', '')).status).toBe(401);
});

it('refuses an alert that names what is not there, or what the engine cannot read', async () => {
  const refusal = async (change: Record<string, unknown>) => {
    const res = await call('POST', '/v1/alerts', asOwner, { ...speeding, ...change });
    expect(res.status).toBe(400);
    return await errorOf(res);
  };
  expect(await refusal({ name: ' ' })).toContain('name');
  expect(await refusal({ actions: [] })).toContain('actions');
  expect(await refusal({ units: { unitIds: ['gone'], groupIds: [] } })).toContain('gone');
  expect(await refusal({ units: { unitIds: [], groupIds: ['gone'] } })).toContain('gone');
  expect(await refusal({ trigger: { kind: 'speed', test: 'above' } })).toContain('above');
  expect(
    await refusal({ trigger: { kind: 'speed', test: 'between', above: 90, below: 50 } }),
  ).toContain('between');
  expect(await refusal({ trigger: { kind: 'connection' }, timing: { forAtLeastS: 60 } })).toContain(
    'does not hold',
  );
  expect(
    await refusal({
      filters: [{ kind: 'schedule', days: [1], from: '08:00', to: '17:00', inside: false }],
    }),
  ).toContain('every day');
  expect(
    await refusal({
      filters: [
        {
          kind: 'schedule',
          days: [1, 2, 3, 4, 5, 6, 7],
          from: '00:00',
          to: '24:00',
          inside: false,
        },
      ],
    }),
  ).toContain('no outside');
  expect(
    await refusal({
      filters: [{ kind: 'schedule', days: [1], from: '08:00', to: '08:00', inside: true }],
    }),
  ).toContain('ends after it starts');
  expect(
    await refusal({
      filters: [
        { kind: 'schedule', days: [1, 2, 3, 4, 5], from: '22:00', to: '06:00', inside: true },
      ],
    }),
  ).toContain('past midnight goes with every day');
  expect(
    await refusal({ trigger: { kind: 'event', types: ['fatigue'] }, edges: ['start', 'end'] }),
  ).toContain('no end');
  expect(
    await refusal({
      trigger: { kind: 'event', types: ['fatigue'] },
      edges: ['start'],
      timing: { ignoreUnderS: 5 },
    }),
  ).toContain('does not hold');
  /// A speed or sensor state is read at a moment's time, so it filters moments only.
  const slow = { kind: 'speed', test: 'below', below: 10 };
  expect(await refusal({ filters: [slow] })).toContain('event or camera');
  const filtered = await call('POST', '/v1/alerts', asOwner, {
    ...speeding,
    trigger: { kind: 'camera', reasons: ['lens_covered'] },
    timing: {},
    filters: [slow],
  });
  expect(filtered.status).toBe(201);
  /// The camera reports its reasons beginning and clearing; the engine never times them.
  for (const timing of [{ forAtLeastS: 30 }, { ignoreUnderS: 5 }])
    expect(
      await refusal({ trigger: { kind: 'camera', reasons: ['lens_covered'] }, timing }),
    ).toContain('camera');
  const many = Array(limits.alertParts.actions + 1).fill(speeding.actions[0]);
  expect(await refusal({ actions: many })).toContain('at most');
  const anyChannel = { kind: 'event', types: ['fatigue'], channel: null };
  expect(await refusal({ trigger: anyChannel, edges: ['start'] })).toContain('channel');
  expect(await refusal({ actions: [{ kind: 'task', assignee: 'nobody', note: '' }] })).toContain(
    'nobody',
  );
  expect(
    await refusal({
      actions: [{ kind: 'push', to: { userIds: [], roles: [], groupPeople: false } }],
    }),
  ).toContain('somebody');

  /// A sensor is named as the units it covers have it, or by a type a unit holds one of.
  const door = { kind: 'sensor', sensor: 'Door', test: 'on' };
  expect(await refusal({ trigger: door, units: { unitIds: ['van'], groupIds: [] } })).toContain(
    'Door',
  );
  expect(await refusal({ trigger: { ...door, sensor: 'Ramp' } })).toContain('Ramp');
  for (const trigger of [door, { ...door, sensor: 'ignition' }]) {
    const ok = await call('POST', '/v1/alerts', asOwner, { ...speeding, trigger });
    expect(ok.status).toBe(201);
  }
});

it('refuses a video, image or webhook action that cannot run', async () => {
  const send = (action: unknown) =>
    call('POST', '/v1/alerts', asOwner, { ...speeding, actions: [action] });
  const refusal = async (action: unknown) => {
    const res = await send(action);
    expect(res.status).toBe(400);
    return await errorOf(res);
  };
  const video = { kind: 'video', channels: [1], beforeS: 0, afterS: 0, quality: 'sd', mode: 'now' };
  expect(await refusal({ ...video })).toBe(
    'actions.0: a clip needs seconds before or after the moment',
  );
  expect(await refusal({ ...video, beforeS: 31 })).toBe(
    'actions.0: at most 30 seconds before and 30 seconds after',
  );
  expect(await refusal({ ...video, afterS: 31 })).toBe(
    'actions.0: at most 30 seconds before and 30 seconds after',
  );
  expect(await refusal({ kind: 'image', channels: [17] })).toBe(
    'actions.0: a channel is a number from 1 to 16',
  );
  expect(await refusal({ kind: 'webhook' })).toBe('actions.0: a webhook needs its url');
  expect(await refusal({ kind: 'webhook', url: 'http://hooks.example.com' })).toBe(
    'actions.0: a webhook url is https',
  );
  expect(await refusal({ kind: 'webhook', url: 'https://u:p@hooks.example.com' })).toBe(
    'actions.0: a webhook url carries no credentials',
  );
  for (const url of [
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://localhost/',
    'https://[::ffff:10.0.0.1]/',
  ])
    expect(await refusal({ kind: 'webhook', url })).toBe(
      'actions.0: a webhook may not reach a private address',
    );
  const res = await send({ kind: 'webhook', url: 'https://hooks.example.com/x' });
  expect(res.status).toBe(201);
  const made = await send({ ...video, channels: [3, 1, 3], beforeS: 5 });
  expect(made.status).toBe(201);
  const saved = (await made.json()) as { actions: { channels: number[] }[] };
  expect(saved.actions[0]?.channels).toEqual([1, 3]);
});

it('saves a clip of 30 s each side and still lists a stored clip with 200 s', async () => {
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 30,
    afterS: 30,
    quality: 'sd',
    mode: 'now',
  };
  const ok = await call('POST', '/v1/alerts', asOwner, { ...speeding, actions: [video] });
  expect(ok.status).toBe(201);
  await db.insert(alert).values({
    id: 'old-long-clip',
    name: 'Old long clip',
    enabled: true,
    level: 'high',
    units: { unitIds: [], groupIds: [] },
    trigger: { kind: 'speed', test: 'above', above: 90 },
    filters: [],
    timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
    edges: ['start'],
    actions: [{ ...video, beforeS: 200, afterS: 200 }],
    createdByName: 'Old',
  });
  const listed = (await (await call('GET', '/v1/alerts', asOwner)).json()) as {
    alerts: { id: string; actions: { beforeS: number; afterS: number }[] }[];
  };
  expect(listed.alerts.find((one) => one.id === 'old-long-clip')?.actions[0]).toMatchObject({
    beforeS: 200,
    afterS: 200,
  });
});

it('lists firings newest first with each action in its order', async () => {
  const made = (await (await call('POST', '/v1/alerts', asOwner, speeding)).json()) as {
    id: string;
  };
  await db.insert(alertFiring).values([
    {
      id: 'f-1',
      alertId: made.id,
      alertName: 'Speeding then',
      level: 'high',
      vehicleId: 'van',
      unitName: 'Van then',
      key: `alert:${made.id}:t-1`,
      at: new Date('2026-12-01T10:00:00Z'),
      edge: 'start',
      trigger: { speed: 97 },
      status: 'fired',
    },
    {
      id: 'f-2',
      alertId: made.id,
      alertName: 'Speeding then',
      level: 'high',
      vehicleId: 'bus',
      unitName: 'Bus then',
      key: `alert:${made.id}:t-2`,
      at: new Date('2026-12-01T11:00:00Z'),
      edge: 'end',
      trigger: { durationS: 40 },
      status: 'late',
    },
  ]);
  await db.insert(alertAction).values([
    {
      id: 'a-2',
      firingId: 'f-1',
      index: 1,
      kind: 'popup',
      action: speeding.actions[1] as AlertAction,
      status: 'waiting',
    },
    {
      id: 'a-1',
      firingId: 'f-1',
      index: 0,
      kind: 'task',
      action: speeding.actions[0] as AlertAction,
      status: 'done',
      tries: 1,
      result: { cardId: 'ev-1' },
    },
  ]);

  const res = await call('GET', `/v1/alerts/${made.id}/firings?pageSize=1`, asViewer);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    total: 2,
    page: 1,
    pageSize: 1,
    firings: [{ id: 'f-2', unitName: 'Bus', alertName: 'Speeding', status: 'late', actions: [] }],
  });
  const all = (await (await call('GET', '/v1/firings?page=2&pageSize=1', asViewer)).json()) as {
    firings: { id: string; actions: { index: number; status: string }[] }[];
  };
  expect(all.firings[0]?.id).toBe('f-1');
  expect(all.firings[0]?.actions.map((one) => [one.index, one.status])).toEqual([
    [0, 'done'],
    [1, 'waiting'],
  ]);
  expect(
    (await (await call('GET', `/v1/alerts/${made.id}`, asViewer)).json()) as object,
  ).toMatchObject({ lastFiredAt: '2026-12-01T11:00:00.000Z' });
  expect((await call('GET', '/v1/alerts/nope/firings', asViewer)).status).toBe(404);

  /// The firings outlive their alert under the names they had, and what they still owed is
  /// cancelled rather than sent; what was done stays done.
  await call('DELETE', `/v1/alerts/${made.id}`, asOwner);
  const kept = (await (await call('GET', '/v1/firings', asViewer)).json()) as {
    firings: { alertId: string | null; alertName: string; actions: { status: string }[] }[];
  };
  expect(kept.firings.map((one) => [one.alertId, one.alertName])).toEqual([
    [null, 'Speeding then'],
    [null, 'Speeding then'],
  ]);
  expect(kept.firings[1]?.actions.map((one) => one.status)).toEqual(['done', 'cancelled']);
});

it('takes a removed unit, group or person out of the alerts naming them, audited', async () => {
  await db.insert(vehicle).values({ id: 'cab', ident: 'cam-cab', name: 'Cab' });
  await db.insert(unitGroup).values({ id: 'grp-2', name: 'Cabs' });
  const save = async (units: object, actions: object[] = speeding.actions) =>
    (
      (await (
        await call('POST', '/v1/alerts', asOwner, { ...speeding, units, actions })
      ).json()) as {
        id: string;
      }
    ).id;
  const onCab = await save({ unitIds: ['cab'], groupIds: [] });
  const onCabs = await save({ unitIds: [], groupIds: ['grp-2'] });
  const reachesOperator = await save({ unitIds: [], groupIds: [] }, [
    { kind: 'popup', to: { userIds: ['operator', 'owner'], roles: [], groupPeople: false } },
  ]);

  expect((await call('DELETE', '/v1/vehicles/cab', asOwner)).status).toBe(200);
  expect((await call('DELETE', '/v1/unit-groups/grp-2', asOwner)).status).toBe(200);
  expect((await call('DELETE', '/v1/users/operator', asOwner)).status).toBe(200);

  const read = async (id: string) =>
    (await (await call('GET', `/v1/alerts/${id}`, asOwner)).json()) as {
      enabled: boolean;
      units: object;
      actions: { to?: { userIds: string[] } }[];
    };
  for (const id of [onCab, onCabs])
    expect(await read(id)).toMatchObject({ enabled: false, units: { unitIds: [], groupIds: [] } });
  expect((await read(reachesOperator)).actions[0]?.to?.userIds).toEqual(['owner']);
  const rows = await db.select({ action: audit.action, target: audit.target }).from(audit);
  for (const id of [onCab, onCabs, reachesOperator])
    expect(rows).toContainEqual({ action: 'alerts.replace', target: id });
});

const depotBody = {
  name: 'Depot',
  colour: '#336699',
  shape: { kind: 'circle', lat: 59.34, lon: 18.06, radiusM: 150 },
};
/// The operator the earlier tests drop is gone, so these alerts act on the owner.
const toOwner = [{ kind: 'task', assignee: 'owner', note: '' }];
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;
const zoneCond = (more: Record<string, unknown>) => ({
  kind: 'zone',
  zoneIds: [],
  groupIds: [],
  inside: true,
  ...more,
});

it('refuses a zone trigger or filter that names no zone, a zone not there, or two place conditions', async () => {
  const depot = await idOf(await call('POST', '/v1/zones', asOwner, depotBody));
  const refusal = async (change: Record<string, unknown>) => {
    const res = await call('POST', '/v1/alerts', asOwner, { ...speeding, ...change });
    expect(res.status).toBe(400);
    return await errorOf(res);
  };
  expect(await refusal({ trigger: zoneCond({}) })).toBe(
    'trigger: a zone condition needs a zone or a zone group',
  );
  expect(await refusal({ trigger: zoneCond({ zoneIds: ['nope'] }) })).toBe(
    'trigger.zoneIds: no zone with id nope',
  );
  expect(await refusal({ trigger: zoneCond({ groupIds: ['nope'] }) })).toBe(
    'trigger.groupIds: no zone group with id nope',
  );
  expect(
    await refusal({
      trigger: zoneCond({ zoneIds: [depot] }),
      filters: [zoneCond({ zoneIds: [depot] })],
    }),
  ).toBe('filters.0: a zone trigger takes no zone filter');
  expect(
    await refusal({
      trigger: zoneCond({ zoneIds: [depot] }),
      filters: [{ kind: 'speed', test: 'above', above: 50 }],
    }),
  ).toBe('filters.0: a speed or sensor filter goes with an event or camera trigger only');
  expect(
    await refusal({
      trigger: { kind: 'connection' },
      timing: {},
      filters: [zoneCond({ zoneIds: [depot] })],
    }),
  ).toBe('filters: a connection takes no filters');
  const most = limits.alertParts;
  const was = most.zones;
  (most as { zones: number }).zones = 1;
  try {
    expect(await refusal({ trigger: zoneCond({ zoneIds: [depot, depot, 'x'] }) })).toBe(
      'trigger: at most 1 zone ids and 1 zone group ids',
    );
  } finally {
    (most as { zones: number }).zones = was;
  }
});

it('saves a zone trigger with a schedule, and a zone filter beside a speed trigger', async () => {
  const depot = await idOf(
    await call('POST', '/v1/zones', asOwner, { ...depotBody, name: 'Depot 2' }),
  );
  const schedule = {
    kind: 'schedule',
    days: [1, 2, 3, 4, 5],
    from: '08:00',
    to: '17:00',
    inside: true,
  };
  const entering = {
    ...speeding,
    actions: toOwner,
    trigger: zoneCond({ zoneIds: [depot, depot] }),
    filters: [schedule],
    timing: {},
  };
  const first = await call('POST', '/v1/alerts', asOwner, entering);
  expect(first.status).toBe(201);
  expect(await first.json()).toMatchObject({
    trigger: zoneCond({ zoneIds: [depot] }),
    filters: [schedule],
  });
  const beside = {
    ...speeding,
    actions: toOwner,
    filters: [zoneCond({ zoneIds: [depot], inside: false })],
  };
  const second = await call('POST', '/v1/alerts', asOwner, beside);
  expect(second.status).toBe(201);
  expect(await second.json()).toMatchObject({ filters: beside.filters });
});

it('takes a removed zone or zone group out of the alerts naming them, audited', async () => {
  const depot = await idOf(
    await call('POST', '/v1/zones', asOwner, { ...depotBody, name: 'Depot 3' }),
  );
  const yard = await idOf(await call('POST', '/v1/zones', asOwner, { ...depotBody, name: 'Yard' }));
  const g = await idOf(await call('POST', '/v1/zone-groups', asOwner, { name: 'Roads' }));
  const save = async (body: object) =>
    idOf(
      await call('POST', '/v1/alerts', asOwner, {
        ...speeding,
        actions: toOwner,
        timing: {},
        ...body,
      }),
    );
  const onlyDepot = await save({ trigger: zoneCond({ zoneIds: [depot] }) });
  const both = await save({ trigger: zoneCond({ zoneIds: [depot, yard] }) });
  const filtered = await save({ filters: [zoneCond({ groupIds: [g] })] });

  expect((await call('DELETE', `/v1/zones/${depot}`, asOwner)).status).toBe(200);
  expect((await call('DELETE', `/v1/zone-groups/${g}`, asOwner)).status).toBe(200);

  const read = async (id: string) =>
    (await (await call('GET', `/v1/alerts/${id}`, asOwner)).json()) as {
      enabled: boolean;
      trigger: { zoneIds: string[] };
      filters: unknown[];
    };
  expect(await read(onlyDepot)).toMatchObject({ enabled: false, trigger: { zoneIds: [] } });
  expect(await read(both)).toMatchObject({ enabled: true, trigger: { zoneIds: [yard] } });
  expect(await read(filtered)).toMatchObject({ enabled: false, filters: [] });
  const rows = await db
    .select({ action: audit.action, target: audit.target, detail: audit.detail })
    .from(audit);
  expect(rows).toContainEqual({
    action: 'alerts.replace',
    target: onlyDepot,
    detail: { zoneRemoved: depot, enabled: false },
  });
  expect(rows).toContainEqual({
    action: 'alerts.replace',
    target: filtered,
    detail: { zoneGroupRemoved: g, enabled: false },
  });
});

it('leaves outside addresses out for whoever may not change alerts', async () => {
  const mail = {
    kind: 'email',
    to: { userIds: [], roles: [], groupPeople: false },
    addresses: ['dispatch@outside.test'],
    subject: 'Speeding',
    body: '',
  };
  const made = (await (
    await call('POST', '/v1/alerts', asOwner, { ...speeding, actions: [mail] })
  ).json()) as { id: string };
  await db.insert(alertFiring).values({
    id: 'f-mail',
    alertId: made.id,
    alertName: 'Speeding',
    level: 'high',
    vehicleId: 'van',
    unitName: 'Van',
    key: `alert:${made.id}:mail`,
    at: new Date('2026-12-02T10:00:00Z'),
    edge: 'start',
    trigger: {},
    status: 'fired',
  });
  await db.insert(alertAction).values({
    id: 'a-mail',
    firingId: 'f-mail',
    index: 0,
    kind: 'email',
    action: mail as AlertAction,
    status: 'done',
    tries: 1,
    result: { to: ['dispatch@outside.test'], done: ['dispatch@outside.test'], held: [] },
  });
  await db.insert(alertAction).values({
    id: 'a-push',
    firingId: 'f-mail',
    index: 1,
    kind: 'push',
    action: { kind: 'push', to: { userIds: [], roles: ['owner'], groupPeople: false } },
    status: 'done',
    tries: 1,
    result: { alarmAt: '2026-12-02T10:00:00.000Z', done: ['https://push.example.com/browser-1'] },
  });
  const seen = async (cookie: string) => ({
    listed: (
      (await (await call('GET', '/v1/alerts', cookie)).json()) as {
        alerts: { id: string; actions: object[] }[];
      }
    ).alerts.find((one) => one.id === made.id)?.actions[0],
    one: (
      (await (await call('GET', `/v1/alerts/${made.id}`, cookie)).json()) as {
        actions: object[];
      }
    ).actions[0],
    fired: (
      (await (await call('GET', `/v1/alerts/${made.id}/firings`, cookie)).json()) as {
        firings: { actions: { result: object | null }[] }[];
      }
    ).firings[0]?.actions.map((one) => one.result),
  });
  const viewer = await seen(asViewer);
  expect(viewer.listed).not.toHaveProperty('addresses');
  expect(viewer.one).not.toHaveProperty('addresses');
  expect(viewer.fired).toEqual([{ held: [] }, { alarmAt: '2026-12-02T10:00:00.000Z' }]);
  const owner = await seen(asOwner);
  expect(owner.one).toMatchObject({ addresses: ['dispatch@outside.test'] });
  expect(owner.fired?.[0]).toMatchObject({ to: ['dispatch@outside.test'] });
  expect(owner.fired?.[1]).toMatchObject({ done: ['https://push.example.com/browser-1'] });
});

it('leaves webhook urls out for whoever may not change alerts', async () => {
  const hook = { kind: 'webhook', url: 'https://hooks.example.com/a' };
  const made = (await (
    await call('POST', '/v1/alerts', asOwner, { ...speeding, name: 'Hooked', actions: [hook] })
  ).json()) as { id: string };
  const read = async (cookie: string) =>
    (
      (await (await call('GET', `/v1/alerts/${made.id}`, cookie)).json()) as {
        actions: object[];
      }
    ).actions[0];
  expect(await read(asViewer)).toEqual({ kind: 'webhook' });
  expect(await read(asOwner)).toEqual({ kind: 'webhook', url: 'https://hooks.example.com/a' });
});

it('tests an alert over a unit as its owner only, writing nothing', async () => {
  const audits = async () => (await db.select({ id: audit.id }).from(audit)).length;
  const before = await audits();
  const test = (cookie: string, body: unknown) => call('POST', '/v1/alerts/test', cookie, body);

  const res = await test(asOwner, { alert: speeding, unitId: 'van', days: 1 });
  expect(res.status).toBe(200);
  expect(Object.keys((await res.json()) as object).sort()).toEqual(
    ['firings', 'from', 'more', 'to', 'total'].sort(),
  );
  expect((await test(asViewer, { alert: speeding, unitId: 'van', days: 1 })).status).toBe(403);
  const nobody = await test(asOwner, { alert: speeding, unitId: 'nope', days: 1 });
  expect(nobody.status).toBe(404);
  expect(await errorOf(nobody)).toBe('no such unit');
  const text = await test(asOwner, { alert: 'some-id', unitId: 'van', days: 1 });
  expect(text.status).toBe(400);
  expect(await errorOf(text)).toBeTruthy();
  const camera = { ...speeding, trigger: { kind: 'camera', reasons: ['blocked'] } };
  expect((await test(asOwner, { alert: camera, unitId: 'van', days: 1 })).status).toBe(400);
  expect(await audits()).toBe(before);
});

it('shows and rolls a webhook secret for whoever may change alerts, auditing both without it', async () => {
  const url = 'https://hooks.example.com/secret';
  const secret = (cookie: string, body: object) =>
    call('POST', '/v1/webhooks/secret', cookie, body);
  const roll = (body: object) => call('POST', '/v1/webhooks/roll', asOwner, body);
  expect((await secret(asOwner, { url })).status).toBe(404);
  const hook = { kind: 'webhook', url };
  const made = await call('POST', '/v1/alerts', asOwner, {
    ...speeding,
    name: 'Signed',
    actions: [hook],
  });
  expect(made.status).toBe(201);
  expect((await secret(asViewer, { url })).status).toBe(403);
  const shown = (await (await secret(asOwner, { url })).json()) as {
    secret: string;
    previousUntil: string | null;
  };
  expect(shown).toMatchObject({ url, previousUntil: null });
  expect(shown.secret).toMatch(/^whsec_/);

  expect(await errorOf(await roll({ url, keepHours: limits.webhook.keepHoursMost + 1 }))).toBe(
    `the old secret may sign for ${limits.webhook.keepHoursMost} hours at the most`,
  );
  const rolled = (await (await roll({ url })).json()) as typeof shown;
  expect(rolled.secret).not.toBe(shown.secret);
  expect(Date.parse(rolled.previousUntil ?? '') - Date.now()).toBeGreaterThan(
    (limits.webhook.keepHours - 1) * 3_600_000,
  );
  const cut = (await (await roll({ url, keepHours: 0 })).json()) as typeof shown;
  expect(cut.previousUntil).toBeNull();

  const rows = await db.select({ action: audit.action, detail: audit.detail }).from(audit);
  const ours = rows.filter((row) => row.action.startsWith('webhooks.'));
  expect(ours.map((row) => row.action)).toEqual([
    'webhooks.reveal',
    'webhooks.roll',
    'webhooks.roll',
  ]);
  for (const one of [shown, rolled, cut])
    expect(JSON.stringify(ours)).not.toContain(one.secret.slice('whsec_'.length));
  expect(ours[0]?.detail).toMatchObject({ host: 'hooks.example.com' });
});
