import type { SensorDef, SensorDefs, SensorPreview } from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const { audit, telemetry, user, vehicle } = await import('../db/schema.js');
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
// The trigger seeds the seven of its protocol.
await db.insert(vehicle).values({ id: 'v1', ident: 'c1', name: 'Van', protocol: 'jt808' });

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

const ids = async () =>
  (
    (await (await send(asOwner, 'GET', '/v1/vehicles/v1/sensors/config')).json()) as SensorDefs
  ).sensors.map((s) => s.id);
it('lists the seven a unit starts with', async () => {
  expect(await ids()).toEqual([
    'speed',
    'ignition',
    'satellites',
    'signal',
    'altitude',
    'heading',
    'odometer',
  ]);
});
it("adds a sensor at the end with its type's icon, and leaves an audit row", async () => {
  const made = await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
    name: 'Fuel',
    type: 'fuelLevel',
    formula: 'ain.0 * 2',
    unit: 'l',
  });
  expect(made.status).toBe(201);
  const fuel = (await made.json()) as SensorDef;
  expect(fuel).toMatchObject({ name: 'Fuel', icon: 'fuel', shown: true, unavailable: null });
  expect((await ids()).at(-1)).toBe(fuel.id);
  const row = (await db.select().from(audit)).find((r) => r.action === 'sensors.write');
  expect(row).toMatchObject({
    target: 'v1',
    detail: { op: 'create', sensorId: fuel.id, name: 'Fuel' },
  });
});
it("refuses a formula that does not parse, with the parser's words", async () => {
  const res = await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
    name: 'Bad',
    type: 'custom',
    formula: 'bit(ain.0',
  });
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: string }).error).toMatch(/^Bad: Expected/);
});
it('refuses a second ignition and a cycle through a validator', async () => {
  expect(
    (
      await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
        name: 'Key',
        type: 'ignition',
        formula: '1',
      })
    ).status,
  ).toBe(400);
  const a = (await (
    await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
      name: 'A',
      type: 'custom',
      formula: 'ain.0',
    })
  ).json()) as SensorDef;
  const b = (await (
    await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
      name: 'B',
      type: 'custom',
      formula: '$[A]',
    })
  ).json()) as SensorDef;
  const res = await send(asOwner, 'PATCH', `/v1/vehicles/v1/sensors/config/${a.id}`, {
    validator: { sensorId: b.id, mode: 'gate' },
  });
  expect(await res.json()).toEqual({ error: 'A depends on itself' });
});
it('refuses a rename or delete that leaves another formula pointing at nothing', async () => {
  const fuel = (await (
    await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
      name: 'Tank',
      type: 'custom',
      formula: 'ain.0',
    })
  ).json()) as SensorDef;
  await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
    name: 'Tank x2',
    type: 'custom',
    formula: '$[Tank] * 2',
  });
  const renamed = await send(asOwner, 'PATCH', `/v1/vehicles/v1/sensors/config/${fuel.id}`, {
    name: 'Vessel',
  });
  expect(await renamed.json()).toEqual({ error: 'Tank x2: no sensor named Tank on this unit' });
  expect((await send(asOwner, 'DELETE', `/v1/vehicles/v1/sensors/config/${fuel.id}`)).status).toBe(
    400,
  );
});
it('asks a lens covered sensor for its channel, and no other type', async () => {
  const path = '/v1/vehicles/v1/sensors/config';
  expect(
    await (
      await send(asOwner, 'POST', path, { name: 'Lens 1', type: 'lensCovered', formula: 'ain.3' })
    ).json(),
  ).toEqual({ error: 'Lens 1: a lens covered sensor names its channel' });
  expect(
    await (
      await send(asOwner, 'POST', path, {
        name: 'Door',
        type: 'customDigital',
        formula: 'ain.4',
        channel: 1,
      })
    ).json(),
  ).toEqual({ error: 'Door: only a lens covered sensor names a channel' });
  const lens = await send(asOwner, 'POST', path, {
    name: 'Lens 1',
    type: 'lensCovered',
    formula: 'ain.3',
    channel: 1,
  });
  expect(lens.status).toBe(201);
  expect(await lens.json()).toMatchObject({ channel: 1, icon: 'cameraOff' });
});
it('keeps system sensors fixed', async () => {
  expect(
    await (
      await send(asOwner, 'PATCH', '/v1/vehicles/v1/sensors/config/speed', { name: 'Pace' })
    ).json(),
  ).toEqual({ error: 'system sensors are fixed' });
  expect((await send(asOwner, 'DELETE', '/v1/vehicles/v1/sensors/config/speed')).status).toBe(400);
});
it('reorders with every id once, and refuses anything else', async () => {
  const now = await ids();
  expect(
    (
      await send(asOwner, 'PUT', '/v1/vehicles/v1/sensors/config/order', {
        ids: [...now].reverse(),
      })
    ).status,
  ).toBe(200);
  expect(await ids()).toEqual([...now].reverse());
  expect(
    (await send(asOwner, 'PUT', '/v1/vehicles/v1/sensors/config/order', { ids: now.slice(1) }))
      .status,
  ).toBe(400);
});
it('holds a unit to FS_SENSORS_PER_UNIT, refuses a viewer, and 404s what is not there', async () => {
  const cap = limits.sensors.perUnit;
  (limits.sensors as { perUnit: number }).perUnit = (await ids()).length;
  try {
    expect(
      await (
        await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
          name: 'Z',
          type: 'custom',
          formula: '1',
        })
      ).json(),
    ).toEqual({ error: `a unit holds at most ${(await ids()).length} sensors` });
  } finally {
    (limits.sensors as { perUnit: number }).perUnit = cap;
  }
  expect(
    (
      await send(asViewer, 'POST', '/v1/vehicles/v1/sensors/config', {
        name: 'Z',
        type: 'custom',
        formula: '1',
      })
    ).status,
  ).toBe(403);
  expect((await send(asOwner, 'GET', '/v1/vehicles/nope/sensors/config')).status).toBe(404);
  expect((await send(asOwner, 'DELETE', '/v1/vehicles/v1/sensors/config/nope')).status).toBe(404);
});
it('holds a name to 1..FS_LONGEST_NAME after trimming, and an interval to from < to', async () => {
  const path = '/v1/vehicles/v1/sensors/config';
  const n = limits.text.longestName;
  const refusal = { error: `a sensor's name is 1 to ${n} characters` };
  expect(
    await (await send(asOwner, 'POST', path, { name: '   ', type: 'custom', formula: '1' })).json(),
  ).toEqual(refusal);
  expect(
    await (
      await send(asOwner, 'POST', path, { name: 'x'.repeat(n + 1), type: 'custom', formula: '1' })
    ).json(),
  ).toEqual(refusal);
  const made = await send(asOwner, 'POST', path, {
    name: ' Trimmed ',
    type: 'custom',
    formula: '1',
  });
  expect(await made.json()).toMatchObject({ name: 'Trimmed' });
  expect(
    await (
      await send(asOwner, 'POST', path, {
        name: 'Band',
        type: 'custom',
        formula: '1',
        intervals: [{ from: 5, to: 5, word: 'Five', tone: 'neutral' }],
      })
    ).json(),
  ).toEqual({ error: 'Band: an interval runs from a smaller value to a larger one' });
  const bounds = { name: 'Bounds', type: 'custom', formula: '1', min: 10, max: 5 };
  expect(await (await send(asOwner, 'POST', path, bounds)).json()).toEqual({
    error: 'Bounds: its lowest valid value is not above its highest',
  });
  const level = (await (
    await send(asOwner, 'POST', path, { ...bounds, max: 10 })
  ).json()) as SensorDef;
  expect(level).toMatchObject({ min: 10, max: 10 });
  const lowered = await send(asOwner, 'PATCH', `${path}/${level.id}`, { max: 9 });
  expect(lowered.status).toBe(400);
  // A field the body does not have is refused, not dropped.
  const misspelt = await send(asOwner, 'POST', path, {
    name: 'Typo',
    type: 'custom',
    formula: '1',
    fromula: 'x',
  });
  expect(misspelt.status).toBe(400);
  expect((await send(asOwner, 'PATCH', `${path}/${level.id}`, { nmae: 'x' })).status).toBe(400);
});

const config = '/v1/vehicles/v1/sensors/config';
const audits = async (op: string) =>
  (await db.select().from(audit)).filter(
    (r) => r.action === 'sensors.write' && (r.detail as { op?: string }).op === op,
  );
const made = async (body: object) =>
  (await (await send(asOwner, 'POST', config, body)).json()) as SensorDef;
const listed = async () =>
  ((await (await send(asOwner, 'GET', config)).json()) as SensorDefs).sensors;

it('changes, reorders and deletes a sensor, leaving an audit row for each', async () => {
  const temp = await made({ name: 'Temp', type: 'custom', formula: 'ain.1' });
  const changed = await send(asOwner, 'PATCH', `${config}/${temp.id}`, {
    unit: '°C',
    name: 'Heat',
  });
  expect(changed.status).toBe(200);
  expect(await changed.json()).toEqual({ ...temp, unit: '°C', name: 'Heat' });
  expect((await listed()).find((s) => s.id === temp.id)).toEqual({
    ...temp,
    unit: '°C',
    name: 'Heat',
  });
  expect((await audits('change')).at(-1)?.detail).toEqual({
    op: 'change',
    sensorId: temp.id,
    name: 'Heat',
    was: 'Temp',
  });
  await send(asOwner, 'PATCH', `${config}/${temp.id}`, { unit: 'K' });
  expect((await audits('change')).at(-1)?.detail).toEqual({
    op: 'change',
    sensorId: temp.id,
    name: 'Heat',
  });

  const order = (await listed()).map((s) => s.id);
  const moved = [temp.id, ...order.filter((id) => id !== temp.id)];
  const reordered = await send(asOwner, 'PUT', `${config}/order`, { ids: moved });
  expect(((await reordered.json()) as SensorDefs).sensors.map((s) => s.id)).toEqual(moved);
  expect((await listed()).map((s) => s.id)).toEqual(moved);
  expect((await audits('reorder')).at(-1)).toMatchObject({
    target: 'v1',
    detail: { op: 'reorder' },
  });

  const gone = await send(asOwner, 'DELETE', `${config}/${temp.id}`);
  expect(await gone.json()).toEqual({ ok: true });
  expect((await listed()).some((s) => s.id === temp.id)).toBe(false);
  expect((await audits('delete')).at(-1)?.detail).toEqual({
    op: 'delete',
    sensorId: temp.id,
    name: 'Heat',
  });
});

it('answers an empty change with the sensor as it was, and writes nothing', async () => {
  const still = await made({ name: 'Still', type: 'custom', formula: 'ain.2' });
  const before = (await audits('change')).length;
  const res = await send(asOwner, 'PATCH', `${config}/${still.id}`, {});
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(still);
  expect((await audits('change')).length).toBe(before);
});

it("moves a type's default icon with the type, and keeps an icon a person chose", async () => {
  const gauge = await made({ name: 'Level', type: 'custom', formula: 'ain.5' });
  expect(gauge.icon).toBe('dot');
  const fuel = await send(asOwner, 'PATCH', `${config}/${gauge.id}`, { type: 'fuelLevel' });
  expect(await fuel.json()).toMatchObject({ type: 'fuelLevel', icon: 'fuel' });
  const back = await send(asOwner, 'PATCH', `${config}/${gauge.id}`, { type: 'custom' });
  expect(await back.json()).toMatchObject({ type: 'custom', icon: 'dot' });

  const chosen = await made({ name: 'Chosen', type: 'custom', formula: 'ain.6', icon: 'lock' });
  const kept = await send(asOwner, 'PATCH', `${config}/${chosen.id}`, { type: 'fuelLevel' });
  expect(await kept.json()).toMatchObject({ type: 'fuelLevel', icon: 'lock' });
  const sent = await send(asOwner, 'PATCH', `${config}/${chosen.id}`, {
    type: 'custom',
    icon: 'fuel',
  });
  expect(await sent.json()).toMatchObject({ type: 'custom', icon: 'fuel' });
});

it('previews a draft over the newest messages', async () => {
  await db.insert(telemetry).values(
    Array.from({ length: 25 }, (_, i) => ({
      ident: 'c1',
      at: new Date(Date.UTC(2026, 4, 4, 8, i)),
      speedKmh: i,
    })),
  );
  const res = await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config/preview', {
    name: 'Double',
    type: 'custom',
    formula: 'position.speed * 2',
  });
  const { points } = (await res.json()) as SensorPreview;
  expect(points).toHaveLength(20);
  expect(points[0]?.at).toBe(new Date(Date.UTC(2026, 4, 4, 8, 5)).toISOString());
  expect(points[19]).toMatchObject({ value: 48, text: '48', state: null });
  expect(
    (
      await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config/preview', {
        name: 'X',
        type: 'custom',
        formula: '1 +',
      })
    ).status,
  ).toBe(400);
});

it('gives a digital sensor created without words On and Off, and a retyped one too', async () => {
  const res = await send(asOwner, 'POST', '/v1/vehicles/v1/sensors/config', {
    name: 'Door',
    type: 'customDigital',
    formula: 'din.1',
  });
  const door = (await res.json()) as SensorDef;
  expect(door.digital?.on.word).toBe('On');
  expect(door.digital?.off.word).toBe('Off');
  const config = '/v1/vehicles/v1/sensors/config';
  const plain = (await (
    await send(asOwner, 'POST', config, { name: 'Plain', type: 'custom', formula: 'din.2' })
  ).json()) as SensorDef;
  expect(plain.digital).toBeNull();
  const flipped = await send(asOwner, 'PATCH', `${config}/${plain.id}`, { type: 'customDigital' });
  expect(((await flipped.json()) as SensorDef).digital?.off.word).toBe('Off');
  const back = await send(asOwner, 'PATCH', `${config}/${plain.id}`, { type: 'custom' });
  expect(((await back.json()) as SensorDef).digital).toBeNull();
});

it("names every parameter the unit's camera has sent, sorted, once each", async () => {
  const { paramKeys } = await import('../db/schema.js');
  await db.insert(paramKeys).values([
    { ident: 'c1', digest: 'a', keys: ['position.valid', 'ain.0', 'din.1'] },
    { ident: 'c1', digest: 'b', keys: ['din.1', 'can.rpm'] },
    { ident: 'other', digest: 'a', keys: ['elsewhere'] },
  ]);
  const res = await send(asViewer, 'GET', '/v1/vehicles/v1/sensors/config');
  expect(((await res.json()) as SensorDefs).parameters).toEqual([
    'ain.0',
    'can.rpm',
    'din.1',
    'position.valid',
  ]);
});
