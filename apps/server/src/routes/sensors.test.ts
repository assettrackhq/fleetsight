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
    { ident: 'ident-2', key: 'fuel.volume', at: new Date(at + 60_000), value: 50 },
    { ident: 'ident-2', key: 'jt808.0xe1', at: new Date(at + 60_000), value: 'abcd' },
  ]);
  const q = `from=${new Date(at).toISOString()}&to=${new Date(at + 120_000).toISOString()}`;
  const body = (await (await app.request(`/veh-2/messages?${q}`)).json()) as {
    more: boolean;
    messages: {
      at: string;
      receivedAt: string;
      kind: string;
      params: Record<string, unknown>;
    }[];
  };
  expect(body.more).toBe(false);
  expect(body.messages.map((m) => [m.kind, m.params['position.valid']])).toEqual([
    ['stored', false],
    ['live', true],
  ]);
  expect(body.messages[0]?.receivedAt).toBe(new Date(at + 3_600_000).toISOString());
  /// What the columns hold stands in for the parameters the message's stored ones lack.
  const columns = { 'engine.ignition.status': false, 'vehicle.mileage': 0, 'gsm.signal.level': 0 };
  expect(body.messages[0]?.params).toEqual({
    'position.valid': false,
    ...columns,
    'fuel.volume': 50,
    'jt808.0xe1': 'abcd',
  });
  expect(body.messages[1]?.params).toEqual({ 'position.valid': true, ...columns });
  expect((await app.request(`/veh-2/messages?from=x&to=y`)).status).toBe(400);
});

it('renames the parameters stored under the old names, each to one new name', async () => {
  const { readFileSync } = await import('node:fs');
  const { sql, eq } = await import('drizzle-orm');
  const at = new Date('2026-06-02T10:00:00.000Z');
  const renamed = {
    alarm_word: 'alarm.bitmask',
    status_word: 'status.bitmask',
    ignition: 'engine.ignition.status',
    gps_fix: 'position.valid',
    door_locked: 'door.lock.status',
    gnss: 'gnss.constellation.enum',
    mileage_km: 'vehicle.mileage',
    fuel_l: 'fuel.volume',
    tacho_speed_kmh: 'tachograph.speed',
    alarm_event_id: 'alarm.event.id',
    video_faults: 'video.alarm.bitmask',
    video_signal_lost: 'video.signal.lost.bitmask',
    video_obstructed: 'video.obstructed.bitmask',
    storage_faults: 'storage.fault.bitmask',
    ext_status: 'vehicle.signal.bitmask',
    io_status: 'io.bitmask',
    analog_0: 'ain.0',
    analog_1: 'ain.1',
    rssi: 'gsm.signal.level',
    satellites: 'position.satellites',
    add_0xe1: 'jt808.0xe1',
    add_0xeb: 'jt808.0xeb',
    eb_0x00b2: 'jt808.0xeb_0x00b2',
    adas_alarm: 'adas.alarm.type',
    adas_alarm_id: 'adas.alarm.id',
    dms_state: 'dms.alarm.state',
    dms_level: 'dms.alarm.level',
    dms_fatigue: 'dms.alarm.fatigue.level',
    adas_front_speed_kmh: 'adas.alarm.front_speed',
    adas_headway_s: 'adas.alarm.headway.duration',
    harsh_seconds: 'harsh.alarm.duration',
    harsh_threshold: 'harsh.alarm.threshold',
    bsd_speed_kmh: 'bsd.alarm.speed',
    bsd_altitude_m: 'bsd.alarm.altitude',
    dms_alarm_no: 'dms.alarm.number',
    dms_files: 'dms.alarm.file.count',
    /// Not the gateway's: a key nobody listed is left as it is.
    fuelPct: 'fuelPct',
    address: 'address',
  };
  await db
    .insert(sensorChange)
    .values(Object.keys(renamed).map((key, value) => ({ ident: 'ident-old', key, at, value })));

  const file = new URL('../../drizzle/0012_parameter_names.sql', import.meta.url);
  await db.transaction(async (tx) => {
    for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
      await tx.execute(sql.raw(statement));
  });

  const rows = await db.select().from(sensorChange).where(eq(sensorChange.ident, 'ident-old'));
  expect(rows.sort((a, b) => Number(a.value) - Number(b.value)).map((row) => row.key)).toEqual(
    Object.values(renamed),
  );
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
