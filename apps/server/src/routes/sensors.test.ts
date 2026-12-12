import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { sensorChange, telemetry, vehicle } = await import('../db/schema.js');
const { sensors } = await import('./sensors.js');
const { limits } = await import('../config/limits.js');
const MAX_POINTS = limits.sensors.chartPoints;
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: '',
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
app.route('/', sensors);

await db.insert(vehicle).values([
  { id: 'veh-1', name: 'Van', ident: 'ident-1' },
  { id: 'veh-2', name: 'Empty', ident: 'ident-2' },
]);

const T0 = Date.parse('2026-05-04T08:00:00.000Z');
await db.insert(telemetry).values(
  Array.from({ length: 2500 }, (_, i) => ({
    ident: 'ident-1',
    at: new Date(T0 + i * 1000),
    speedKmh: i % 100,
    acc: i % 2 === 0,
    satellites: 9,
    rssi: 20,
    altitudeM: 40,
    headingDeg: 90,
    odometerKm: 1000 + i / 100,
  })),
);

type Now = { sensors: { key: string; value: string; at: string }[] };
type Series = {
  sensors: { key: string }[];
  points: {
    at: string;
    position: { latitude: number; longitude: number };
    values: Record<string, number>;
  }[];
};

it('reads the newest row as the current sensors', async () => {
  const body = (await (await app.request('/veh-1/sensors')).json()) as Now;
  const speed = body.sensors.find((s) => s.key === 'speed');
  expect(speed?.value).toBe('99 km/h');
  expect(speed?.at).toBe(new Date(T0 + 2499 * 1000).toISOString());
  expect(body.sensors.find((s) => s.key === 'ignition')?.value).toBe('Off');
});

it('answers an empty list for a unit that has sent nothing, and 404 for no unit', async () => {
  expect(await (await app.request('/veh-2/sensors')).json()).toEqual({ sensors: [] });
  expect((await app.request('/nope/sensors')).status).toBe(404);
});

it('thins a long window to at most MAX_POINTS, keeping both ends', async () => {
  const from = new Date(T0).toISOString();
  const to = new Date(T0 + 3_000_000).toISOString();
  const body = (await (
    await app.request(`/veh-1/sensors/series?from=${from}&to=${to}`)
  ).json()) as Series;
  expect(body.points.length).toBeLessThanOrEqual(MAX_POINTS + 1);
  expect(body.points[0]?.at).toBe(from);
  expect(body.points.at(-1)?.at).toBe(new Date(T0 + 2499 * 1000).toISOString());
  expect(body.points[0]?.values.ignition).toBe(1);
  expect(typeof body.points[0]?.position.latitude).toBe('number');
  expect(body.sensors.map((s) => s.key)).toContain('altitude');
});

it('refuses a bad or oversized window', async () => {
  expect((await app.request('/veh-1/sensors/series?from=x&to=y')).status).toBe(400);
  const late = '2026-05-04T09:00:00.000Z';
  const early = '2026-05-04T08:00:00.000Z';
  expect((await app.request(`/veh-1/sensors/series?from=${late}&to=${early}`)).status).toBe(400);
  expect(
    (await app.request(`/veh-1/sensors/series?from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z`))
      .status,
  ).toBe(400);
});

it('lists every message newest first, a no-fix one and its params included', async () => {
  const at = Date.parse('2026-06-01T10:00:00.000Z');
  await db.insert(telemetry).values([
    {
      ident: 'ident-2',
      at: new Date(at),
      valid: true,
      kind: 'live',
      receivedAt: new Date(at + 900),
    },
    {
      ident: 'ident-2',
      at: new Date(at + 60_000),
      valid: false,
      kind: 'stored',
      receivedAt: new Date(at + 3_600_000),
    },
  ]);
  await db.insert(sensorChange).values([
    { ident: 'ident-2', key: 'fuel_l', at: new Date(at + 60_000), value: 50 },
    { ident: 'ident-2', key: 'add_0xe1', at: new Date(at + 60_000), value: 'abcd' },
  ]);
  const q = `from=${new Date(at).toISOString()}&to=${new Date(at + 120_000).toISOString()}`;
  const body = (await (await app.request(`/veh-2/messages?${q}`)).json()) as {
    more: boolean;
    messages: { at: string; receivedAt: string; kind: string; valid: boolean; params: object }[];
  };
  expect(body.more).toBe(false);
  expect(body.messages.map((m) => [m.kind, m.valid])).toEqual([
    ['stored', false],
    ['live', true],
  ]);
  expect(body.messages[0]?.receivedAt).toBe(new Date(at + 3_600_000).toISOString());
  expect(body.messages[0]?.params).toEqual({ fuel_l: 50, add_0xe1: 'abcd' });
  expect(body.messages[1]?.params).toEqual({});
  expect((await app.request(`/veh-2/messages?from=x&to=y`)).status).toBe(400);
});

const { fleetSensors } = await import('./sensors.js');
const fleet = new Hono<Vars>();
fleet.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
fleet.route('/', fleetSensors);

type Fleet = { units: { unitId: string; sensors: { key: string; value: string }[] }[] };
const fleetOf = async (query: string) => (await (await fleet.request(`/${query}`)).json()) as Fleet;

it('reads the latest sensors of many units in fleet order, skipping ids that are no unit', async () => {
  const two = await fleetOf('?units=veh-2,veh-1,nope');
  expect(two.units.map((u) => u.unitId)).toEqual(['veh-2', 'veh-1']);
  expect(two.units[1]?.sensors.find((s) => s.key === 'speed')?.value).toBe('99 km/h');
  expect((await fleetOf('?units=veh-1&units=veh-2')).units).toHaveLength(2);
  expect((await fleetOf('')).units.map((u) => u.unitId)).toEqual(['veh-2', 'veh-1']);
});
