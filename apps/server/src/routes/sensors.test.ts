import type { Sensor, SensorDef } from '@routly/contract';
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { paramKeys, sensor, sensorChange, telemetry, vehicle } = await import('../db/schema.js');
const { and, eq, inArray } = await import('drizzle-orm');
const { latestReadings } = await import('../domain/ingest/index.js');
const { readingsOf } = await import('../domain/ingest/sensors.js');
const { readPage } = await import('../domain/ingest/lookBack.js');
type PageReader = import('../domain/ingest/lookBack.js').PageReader;
const { createSensor, deleteSensor } = await import('../domain/sensors/index.js');
const { digestOf } = await import('../domain/ingest/keySets.js');
const { sensors } = await import('./sensors.js');
const { limits } = await import('../config/limits.js');
const MAX_POINTS = limits.sensors.chartPoints;
const { Hono } = await import('hono');

/// Units as the move to raw parameters left them: the rows these tests store are from before it,
/// and carry the old names, which their sensors read from the columns that held them.
const LEGACY = {
  ignition: '(bit(jt808.status, 1) ?? engine.ignition.status)',
  signal: '(jt808.0x30 ?? gsm.signal.level)',
  odometer: '((jt808.0x01 / 10) ?? vehicle.mileage)',
};
async function legacyUnits(rows: typeof vehicle.$inferInsert | (typeof vehicle.$inferInsert)[]) {
  const list = [rows].flat().map((r) => ({ ...r, protocol: 'jt808' as const }));
  await db.insert(vehicle).values(list);
  const ids = list.map((r) => r.id);
  for (const [id, formula] of Object.entries(LEGACY))
    await db
      .update(sensor)
      .set({ formula })
      .where(and(inArray(sensor.vehicleId, ids), eq(sensor.id, id)));
}

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: '',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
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

await legacyUnits([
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

type Now = { sensors: Sensor[] };

let statements = 0;
const execute = PglitePreparedQuery.prototype.execute;
const asked = async <T>(run: () => Promise<T>): Promise<{ value: T; statements: number }> => {
  statements = 0;
  PglitePreparedQuery.prototype.execute = function (
    this: unknown,
    ...args: Parameters<typeof execute>
  ) {
    statements += 1;
    return execute.apply(this as never, args);
  } as typeof execute;
  try {
    return { value: await run(), statements };
  } finally {
    PglitePreparedQuery.prototype.execute = execute;
  }
};
type Series = {
  sensors: { key: string }[];
  points: {
    at: string;
    position: { latitude: number; longitude: number } | null;
    values: Record<string, number>;
  }[];
};

it('reads the newest row as the current sensors', async () => {
  const body = (await (await app.request('/veh-1/sensors')).json()) as Now;
  const speed = body.sensors.find((s) => s.key === 'speed');
  expect(speed?.value).toBe('99 km/h');
  expect(speed?.at).toBe(new Date(T0 + 2499 * 1000).toISOString());
  expect(body.sensors.find((s) => s.key === 'ignition')?.value).toBe('Off');
  expect(body.sensors.find((s) => s.key === 'ignition')).toEqual({
    key: 'ignition',
    label: 'Ignition',
    value: 'Off',
    at: new Date(T0 + 2499 * 1000).toISOString(),
    type: 'ignition',
    unit: '',
    icon: 'key',
    state: 'Off',
    raw: 0,
  });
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
  expect(typeof body.points[0]?.position?.latitude).toBe('number');
  expect(body.sensors.map((s) => s.key)).toContain('altitude');
});

it('evaluates every message before thinning, so prev() sees the real previous one', async () => {
  await db.insert(sensorChange).values(
    Array.from({ length: 2500 }, (_, i) => ({
      ident: 'ident-1',
      key: 'ain.0',
      at: new Date(T0 + i * 1000),
      value: i,
    })),
  );
  const step = (await createSensor('veh-1', {
    name: 'Step',
    type: 'custom',
    formula: 'ain.0 - prev(ain.0)',
  })) as SensorDef;
  const body = (await (
    await app.request(
      `/veh-1/sensors/series?from=${new Date(T0).toISOString()}&to=${new Date(T0 + 3_000_000).toISOString()}`,
    )
  ).json()) as Series;
  expect(body.points.length).toBeLessThan(2500);
  expect(body.points[0]?.values).not.toHaveProperty(step.id);
  expect(body.points.slice(1).every((p) => p.values[step.id] === 1)).toBe(true);
  // A window starting mid-history reads prev() of the message before it.
  const later = (await (
    await app.request(
      `/veh-1/sensors/series?from=${new Date(T0 + 1_000_000).toISOString()}&to=${new Date(T0 + 3_000_000).toISOString()}`,
    )
  ).json()) as Series;
  expect(later.points.every((p) => p.values[step.id] === 1)).toBe(true);
  // An accumulator is decided only by a run from the first message.
  const count = (await createSensor('veh-1', {
    name: 'Count',
    type: 'custom',
    formula: '(prev($[Count]) ?? 0) + 1',
  })) as SensorDef;
  const counted = (await (
    await app.request(
      `/veh-1/sensors/series?from=${new Date(T0 + 1_000_000).toISOString()}&to=${new Date(T0 + 3_000_000).toISOString()}`,
    )
  ).json()) as Series;
  expect(counted.points.map((p) => p.values[count.id])).toEqual(
    counted.points.map((p) => (Date.parse(p.at) - T0) / 1000 + 1),
  );
  await deleteSensor('veh-1', count.id);
});

it('refuses a chart window with more messages than it evaluates, and says to narrow it', async () => {
  const cap = limits.sensors.evaluateMessages;
  (limits.sensors as { evaluateMessages: number }).evaluateMessages = 100;
  try {
    const res = await app.request(
      `/veh-1/sensors/series?from=${new Date(T0).toISOString()}&to=${new Date(T0 + 3_000_000).toISOString()}`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'this window holds more than 100 messages; narrow the window',
    });
  } finally {
    (limits.sensors as { evaluateMessages: number }).evaluateMessages = cap;
  }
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
      sensors: Record<string, unknown>;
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
  expect(body.messages[1]?.sensors).toEqual({
    speed: 0,
    ignition: 0,
    satellites: 0,
    signal: 0,
    altitude: 0,
    heading: 0,
    odometer: 0,
  });
  expect((await app.request(`/veh-2/messages?from=x&to=y`)).status).toBe(400);
});

it('renames the parameters stored under the old names, each to one new name', async () => {
  const { readFileSync } = await import('node:fs');
  const { sql, eq } = await import('drizzle-orm');
  const at = new Date('2026-06-02T10:00:00.000Z');
  const renamed = {
    alarm_word: 'alarm.bitmask',
    status_word: 'status.bitmask',
    door_locked: 'door.lock.status',
    gnss: 'gnss.constellation.enum',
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

type Fleet = {
  units: { unitId: string; sensors: { key: string; value: string }[] }[];
  total: number;
  page: number;
};
const fleetOf = async (query: string) => (await (await fleet.request(`/${query}`)).json()) as Fleet;

it('reads the latest sensors of many units in fleet order, skipping ids that are no unit', async () => {
  const two = await fleetOf('?units=veh-2,veh-1,nope');
  expect(two.units.map((u) => u.unitId)).toEqual(['veh-2', 'veh-1']);
  expect(two.units[1]?.sensors.find((s) => s.key === 'speed')?.value).toBe('99 km/h');
  expect((await fleetOf('?units=veh-1&units=veh-2')).units).toHaveLength(2);
  expect((await fleetOf('')).units.map((u) => u.unitId)).toEqual(['veh-2', 'veh-1']);
  /// Past the last page is an empty page, not an error; the count still says how many there are.
  expect(await fleetOf('?page=2')).toMatchObject({ units: [], total: 2, page: 2 });
  expect(await fleetOf('?page=nonsense')).toMatchObject({ page: 1 });
});

it('shows the last valid value and its time, never the Use value', async () => {
  await legacyUnits({ id: 'veh-3', name: 'Temp', ident: 'ident-3' });
  const [carried, bare] = await db
    .insert(paramKeys)
    .values([
      {
        ident: 'ident-3',
        digest: digestOf(['ain.0', 'position.valid']),
        keys: ['ain.0', 'position.valid'],
      },
      { ident: 'ident-3', digest: digestOf(['position.valid']), keys: ['position.valid'] },
    ])
    .returning();
  const t1 = new Date('2026-05-04T09:00:00.000Z');
  const t2 = new Date('2026-05-04T09:01:00.000Z');
  await db.insert(telemetry).values([
    { ident: 'ident-3', at: t1, keysId: carried?.id },
    { ident: 'ident-3', at: t2, keysId: bare?.id },
  ]);
  await db.insert(sensorChange).values({ ident: 'ident-3', key: 'ain.0', at: t1, value: 21.5 });
  await createSensor('veh-3', {
    name: 'Temp',
    type: 'custom',
    formula: 'ain.0',
    unit: '°C',
    unavailable: 0,
  });
  await createSensor('veh-3', { name: 'Never', type: 'custom', formula: 'ain.9' });
  const now = ((await (await app.request('/veh-3/sensors')).json()) as Now).sensors;
  expect(now.find((s) => s.label === 'Temp')).toMatchObject({
    value: '21.5 °C',
    at: t1.toISOString(),
    raw: 21.5,
  });
  expect(now.find((s) => s.label === 'Never')).toMatchObject({ value: 'N/A', at: null, raw: null });
  expect(now.find((s) => s.key === 'speed')?.at).toBe(t2.toISOString());
});

it('finds a last valid value older than one look-back page', async () => {
  expect(limits.sensors.latestPage).toBe(2);
  await legacyUnits({ id: 'veh-4', name: 'Deep', ident: 'ident-4' });
  const [carried, bare] = await db
    .insert(paramKeys)
    .values([
      {
        ident: 'ident-4',
        digest: digestOf(['ain.0', 'position.valid']),
        keys: ['ain.0', 'position.valid'],
      },
      { ident: 'ident-4', digest: digestOf(['position.valid']), keys: ['position.valid'] },
    ])
    .returning();
  const at = (m: number) => new Date(Date.UTC(2026, 4, 5, 9, m));
  await db.insert(telemetry).values(
    Array.from({ length: 5 }, (_, i) => ({
      ident: 'ident-4',
      at: at(i),
      keysId: (i === 0 ? carried : bare)?.id,
    })),
  );
  await db.insert(sensorChange).values({ ident: 'ident-4', key: 'ain.0', at: at(0), value: 3.5 });
  await createSensor('veh-4', { name: 'Deep', type: 'custom', formula: 'ain.0' });
  const now = (await latestReadings('veh-4')) ?? [];
  expect(now.find((s) => s.label === 'Deep')).toMatchObject({
    value: '3.5',
    at: at(0).toISOString(),
    raw: 3.5,
  });
  expect(now.find((s) => s.key === 'speed')?.at).toBe(at(4).toISOString());
  expect(now.find((s) => s.key === 'odometer')).toMatchObject({ value: 'N/A', at: null });
});

it('reads the fix a device sent off a message stored with a key set', async () => {
  await legacyUnits({ id: 'veh-fix', name: 'Fix', ident: 'ident-fix' });
  const [set] = await db
    .insert(paramKeys)
    .values({ ident: 'ident-fix', digest: digestOf(['position.valid']), keys: ['position.valid'] })
    .returning();
  const at = (m: number) => new Date(Date.UTC(2026, 4, 6, 9, m));
  await db.insert(telemetry).values([
    { ident: 'ident-fix', at: at(0), keysId: set?.id, fix: true },
    { ident: 'ident-fix', at: at(1), keysId: set?.id, fix: false },
  ]);
  await createSensor('veh-fix', { name: 'Own fix', type: 'custom', formula: 'position.fix' });
  const now = (await latestReadings('veh-fix')) ?? [];
  expect(now.find((s) => s.label === 'Own fix')).toMatchObject({ at: at(1).toISOString() });
  expect(now.find((s) => s.label === 'Own fix')?.value).not.toBe('N/A');
});

it('reads a sensor nothing ever carried in the same statements whatever the history length', async () => {
  const unit = async (id: string, n: number) => {
    await legacyUnits({ id, name: id, ident: `ident-${id}` });
    const [set] = await db
      .insert(paramKeys)
      .values({
        ident: `ident-${id}`,
        digest: digestOf(['position.valid']),
        keys: ['position.valid'],
      })
      .returning();
    await db.insert(telemetry).values(
      Array.from({ length: n }, (_, i) => ({
        ident: `ident-${id}`,
        at: new Date(Date.UTC(2026, 4, 6) + i * 1000),
        keysId: set?.id,
      })),
    );
    await createSensor(id, { name: 'Never', type: 'custom', formula: 'ain.9' });
    return asked(() => latestReadings(id));
  };
  const short = await unit('veh-n5', 5);
  const long = await unit('veh-n500', 500);
  expect(long.statements).toBe(short.statements);
  expect(long.value?.find((s) => s.label === 'Never')).toMatchObject({ value: 'N/A', at: null });
  expect(long.value?.find((s) => s.key === 'speed')?.at).toBe(
    new Date(Date.UTC(2026, 4, 6) + 499_000).toISOString(),
  );
});

it('walks back in pages of 2, 20, 200 and then the most, one page at a time', async () => {
  const most = limits.sensors.lookBackPageMost;
  (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 500;
  try {
    await legacyUnits({ id: 'veh-w', name: 'Walk', ident: 'ident-w' });
    const [set] = await db
      .insert(paramKeys)
      .values({
        ident: 'ident-w',
        digest: digestOf(['ain.0', 'position.valid']),
        keys: ['ain.0', 'position.valid'],
      })
      .returning();
    await db.insert(telemetry).values(
      Array.from({ length: 1500 }, (_, i) => ({
        ident: 'ident-w',
        at: new Date(Date.UTC(2026, 4, 7) + i * 1000),
        keysId: set?.id,
      })),
    );
    await db
      .insert(sensorChange)
      .values({ ident: 'ident-w', key: 'ain.0', at: new Date(Date.UTC(2026, 4, 7)), value: 5 });
    await createSensor('veh-w', { name: 'Never valid', type: 'custom', formula: 'ain.0', max: 1 });
    const sizes: number[] = [];
    const now = await readingsOf([{ id: 'veh-w', ident: 'ident-w' }], async (units, size) => {
      sizes.push(size);
      return readPage(units, size);
    });
    // 2 + 20 + 200 + 500 + 500 = 1222 read; the sixth page asks 500 and gets the last 278.
    expect(sizes).toEqual([2, 20, 200, 500, 500, 500]);
    expect(now.get('veh-w')?.find((s) => s.label === 'Never valid')).toMatchObject({
      value: 'N/A',
      at: null,
    });
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
});

/// A unit whose messages carry ain.0 where `ain` holds a number and nothing where it holds null,
/// with X = ain.0 and Y as given. Read with pages of 2 and then at most 3.
async function prevUnit(id: string, ain: (number | null)[], y: string | Record<string, unknown>) {
  const { compileSet, evaluateAlong, sensorsOf } = await import('../domain/sensors/index.js');
  const { inputsOf } = await import('../domain/ingest/along.js');
  const { paramsAlong } = await import('../domain/ingest/paramsRead.js');
  const ident = `ident-${id}`;
  await legacyUnits({ id, name: id, ident });
  const [carried, bare] = await db
    .insert(paramKeys)
    .values([
      { ident, digest: digestOf(['ain.0', 'position.valid']), keys: ['ain.0', 'position.valid'] },
      { ident, digest: digestOf(['position.valid']), keys: ['position.valid'] },
    ])
    .returning();
  const at = (i: number) => new Date(Date.UTC(2026, 4, 8, 9) + i * 1000);
  await db
    .insert(telemetry)
    .values(ain.map((v, i) => ({ ident, at: at(i), keysId: (v === null ? bare : carried)?.id })));
  await db
    .insert(sensorChange)
    .values(
      ain.flatMap((value, i) =>
        value === null ? [] : [{ ident, key: 'ain.0', at: at(i), value }],
      ),
    );
  await createSensor(id, { name: 'X', type: 'custom', formula: 'ain.0' });
  await createSensor(id, {
    name: 'Y',
    type: 'custom',
    ...(typeof y === 'string' ? { formula: y } : y),
  });

  const most = limits.sensors.lookBackPageMost;
  (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 3;
  try {
    const read = await asked(async () => (await latestReadings(id)) ?? []);
    const set = compileSet((await sensorsOf([id])).get(id) ?? []);
    if ('error' in set) throw new Error(set.error);
    const rows = [...((await readPage([{ ident, before: null }], 10_000)).get(ident) ?? [])];
    rows.reverse();
    const params = await paramsAlong(
      ident,
      rows.map((r) => r.at),
      ['ain.0'],
    );
    const inputs = inputsOf(rows, params);
    const once = evaluateAlong(set, inputs);
    const newest = (name: string) => {
      const sensorId = set.byName.get(name)?.id ?? '';
      for (let j = once.length - 1; j >= 0; j -= 1) {
        const v = once[j]?.get(sensorId) ?? null;
        if (v !== null) return { raw: v, at: inputs[j]?.at.toISOString() };
      }
      return { raw: null, at: null };
    };
    return { now: read.value, statements: read.statements, newest, at };
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
}

/// `older` messages that carry nothing, one that carries ain.0 = 7, then six that do not: X is null
/// on every row after it, the oldest row of the newest page included, so Y's prev() reaches back
/// past that page.
const trail = (older: number) => [...Array(older).fill(null), 7, ...Array(6).fill(null)];

it('reads prev() of a plain sensor across a page edge exactly, without going to the first message', async () => {
  const short = await prevUnit('veh-p5', trail(5), 'prev($[X])');
  const long = await prevUnit('veh-p300', trail(300), 'prev($[X])');
  for (const u of [short, long]) {
    const y = u.now.find((s) => s.label === 'Y');
    expect(y).toMatchObject(u.newest('y'));
    expect(y).toMatchObject({ value: '7', at: u.at(u === short ? 11 : 306).toISOString() });
  }
  // 295 more messages before the one that decides it, and not one more statement.
  expect(long.statements).toBe(short.statements);
});

it('reads an accumulator over prev() as one pass from the first message does', async () => {
  const u = await prevUnit('veh-acc', trail(4), '(prev($[Y]) ?? 0) + 1');
  const y = u.now.find((s) => s.label === 'Y');
  expect(y).toMatchObject(u.newest('y'));
  expect(y).toMatchObject({ value: '11', at: u.at(10).toISOString() });
});

it('reads prev() of a parameter across a page edge exactly, without going to the first message', async () => {
  const short = await prevUnit('veh-q5', trail(5), 'prev(ain.0)');
  const long = await prevUnit('veh-q300', trail(300), 'prev(ain.0)');
  for (const u of [short, long]) {
    const y = u.now.find((s) => s.label === 'Y');
    expect(y).toMatchObject(u.newest('y'));
    expect(y).toMatchObject({ value: '7', at: u.at(u === short ? 11 : 306).toISOString() });
  }
  expect(long.statements).toBe(short.statements);
});

it('finds a blocked value older than the page it blocked in when a bound nulls the newer ones', async () => {
  // X is 3, then 7; Y = prev(X) passes only up to 5, so its last valid value is 3, at the third
  // message, older than the newest page where it blocked.
  const u = await prevUnit('veh-b', [3, null, 7, null, null, null, null], {
    formula: 'prev($[X])',
    max: 5,
  });
  const y = u.now.find((s) => s.label === 'Y');
  expect(y).toMatchObject(u.newest('y'));
  expect(y).toMatchObject({ value: '3', at: u.at(2).toISOString() });
});

it('reads a message without a fix: ignition moves, speed keeps its last fix and its time', async () => {
  const at = Date.UTC(2026, 4, 9, 9);
  await legacyUnits({ id: 'veh-nofix', name: 'Parked', ident: 'ident-nofix' });
  await db.insert(telemetry).values([
    { ident: 'ident-nofix', at: new Date(at), valid: true, speedKmh: 50, acc: false },
    { ident: 'ident-nofix', at: new Date(at + 60_000), valid: false, speedKmh: 0, acc: true },
  ]);
  const now = (await latestReadings('veh-nofix')) ?? [];
  expect(now.find((s) => s.key === 'ignition')).toMatchObject({
    value: 'On',
    at: new Date(at + 60_000).toISOString(),
  });
  expect(now.find((s) => s.key === 'speed')).toMatchObject({
    value: '50 km/h',
    at: new Date(at).toISOString(),
  });
});

it('reads prev() across a message without a fix alike in the chart and the table', async () => {
  const at = Date.UTC(2026, 4, 10, 9);
  const ident = 'ident-gap';
  await legacyUnits({ id: 'veh-gap', name: 'Gap', ident });
  await db
    .insert(telemetry)
    .values(
      [true, false, true].map((valid, i) => ({ ident, at: new Date(at + i * 60_000), valid })),
    );
  await db
    .insert(sensorChange)
    .values(
      [1, 2, 4].map((value, i) => ({ ident, key: 'ain.0', at: new Date(at + i * 60_000), value })),
    );
  const step = (await createSensor('veh-gap', {
    name: 'Step',
    type: 'custom',
    formula: 'ain.0 - prev(ain.0)',
  })) as SensorDef;
  const q = `from=${new Date(at).toISOString()}&to=${new Date(at + 120_000).toISOString()}`;
  const chart = (await (await app.request(`/veh-gap/sensors/series?${q}`)).json()) as Series;
  const table = (await (await app.request(`/veh-gap/messages?${q}`)).json()) as {
    messages: { sensors: Record<string, unknown> }[];
  };
  // The message without a fix is a point too, with no position to draw.
  expect(chart.points.map((p) => p.values[step.id])).toEqual([undefined, 1, 2]);
  expect(chart.points[1]?.position).toBeNull();
  expect(table.messages.map((m) => m.sensors[step.id])).toEqual([2, 1, undefined]);
});

it('starts a preview where the chart would: prev() reads the message before', async () => {
  const at = (i: number) => new Date(Date.UTC(2026, 4, 11, 9) + i * 1000);
  const ident = 'ident-preview';
  await legacyUnits({ id: 'veh-preview', name: 'Preview', ident });
  await db.insert(telemetry).values(Array.from({ length: 30 }, (_, i) => ({ ident, at: at(i) })));
  await db
    .insert(sensorChange)
    .values(
      Array.from({ length: 30 }, (_, i) => ({ ident, key: 'ain.0', at: at(i), value: i * i })),
    );
  const formula = 'ain.0 - prev(ain.0)';
  const saved = (await createSensor('veh-preview', {
    name: 'Step',
    type: 'custom',
    formula,
  })) as SensorDef;
  const res = await app.request('/veh-preview/sensors/config/preview', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Draft', type: 'custom', formula }),
  });
  const { points } = (await res.json()) as { points: { at: string; value: unknown }[] };
  expect(points).toHaveLength(limits.sensors.previewMessages);
  const first = points[0];
  // The newest twenty of thirty: the first is message 10, and 10² - 9² is 19.
  expect(first).toMatchObject({ at: at(10).toISOString(), value: 19 });
  const iso = at(10).toISOString();
  const chart = (await (
    await app.request(`/veh-preview/sensors/series?from=${iso}&to=${iso}`)
  ).json()) as Series;
  expect(chart.points[0]?.values[saved.id]).toBe(first?.value);
});

it('reads Speed N/A for a unit that never had a fix, without walking its history', async () => {
  const unit = async (id: string, n: number) => {
    const ident = `ident-${id}`;
    await legacyUnits({ id, name: id, ident });
    const [keys] = await db
      .insert(paramKeys)
      .values({ ident, digest: digestOf(['position.valid']), keys: ['position.valid'] })
      .returning();
    await db.insert(telemetry).values(
      Array.from({ length: n }, (_, i) => ({
        ident,
        at: new Date(Date.UTC(2026, 4, 12, 9) + i * 1000),
        valid: false,
        keysId: keys?.id,
      })),
    );
    return await asked(async () => (await latestReadings(id)) ?? []);
  };
  const short = await unit('veh-nofix5', 5);
  const long = await unit('veh-nofix500', 500);
  expect(long.value.find((s) => s.key === 'speed')).toMatchObject({ value: 'N/A', at: null });
  expect(long.statements).toBe(short.statements);
});

it('finds an old fix past many messages without one, in the same statements however many', async () => {
  const unit = async (id: string, n: number) => {
    const ident = `ident-${id}`;
    const t = (i: number) => new Date(Date.UTC(2026, 4, 13, 9) + i * 1000);
    await legacyUnits({ id, name: id, ident });
    await db.insert(telemetry).values([
      { ident, at: t(0), valid: true, speedKmh: 33 },
      ...Array.from({ length: n }, (_, i) => ({
        ident,
        at: t(i + 1),
        valid: false,
        speedKmh: 0,
      })),
    ]);
    const read = await asked(async () => (await latestReadings(id)) ?? []);
    return { ...read, at: t(0).toISOString() };
  };
  const short = await unit('veh-old5', 5);
  const long = await unit('veh-old500', 500);
  for (const u of [short, long])
    expect(u.value.find((s) => s.key === 'speed')).toMatchObject({ value: '33 km/h', at: u.at });
  expect(long.statements).toBe(short.statements);
});

it('jumps to the old fix once the last other open sensor is found further back', async () => {
  const unit = async (id: string, n: number) => {
    const ident = `ident-${id}`;
    const t = (i: number) => new Date(Date.UTC(2026, 4, 14, 9) + i * 1000);
    await legacyUnits({ id, name: id, ident });
    const [bare, fuel] = await db
      .insert(paramKeys)
      .values([
        { ident, digest: digestOf(['position.valid']), keys: ['position.valid'] },
        { ident, digest: digestOf(['ain.1', 'position.valid']), keys: ['ain.1', 'position.valid'] },
      ])
      .returning();
    const carrier = n - 10;
    await db.insert(telemetry).values([
      { ident, at: t(0), valid: true, speedKmh: 33, keysId: bare?.id },
      ...Array.from({ length: n }, (_, i) => ({
        ident,
        at: t(i + 1),
        valid: false,
        keysId: (i + 1 === carrier ? fuel : bare)?.id,
      })),
    ]);
    await db.insert(sensorChange).values({ ident, key: 'ain.1', at: t(carrier), value: 7 });
    await createSensor(id, { name: 'Fuel', type: 'custom', formula: 'ain.1' });
    const read = await asked(async () => (await latestReadings(id)) ?? []);
    return { ...read, fix: t(0).toISOString(), fuel: t(carrier).toISOString() };
  };
  const short = await unit('veh-jump50', 50);
  const long = await unit('veh-jump500', 500);
  for (const u of [short, long]) {
    expect(u.value.find((s) => s.key === 'speed')).toMatchObject({ value: '33 km/h', at: u.fix });
    expect(u.value.find((s) => s.label === 'Fuel')).toMatchObject({ value: '7', at: u.fuel });
  }
  expect(long.statements).toBe(short.statements);
});

it('reads a formula that holds without its parameter as a single pass does', async () => {
  const at = Date.UTC(2026, 4, 15, 9);
  const ident = 'ident-held';
  await legacyUnits({ id: 'veh-held', name: 'Held', ident });
  const [keys] = await db
    .insert(paramKeys)
    .values({ ident, digest: digestOf(['position.valid']), keys: ['position.valid'] })
    .returning();
  await db
    .insert(telemetry)
    .values([0, 1, 2].map((i) => ({ ident, at: new Date(at + i * 1000), keysId: keys?.id })));
  const held = (await createSensor('veh-held', {
    name: 'Held',
    type: 'custom',
    formula: 'ain.9 ?? 0',
  })) as SensorDef;
  const now = (await latestReadings('veh-held')) ?? [];
  expect(now.find((s) => s.key === held.id)).toMatchObject({ value: '0', raw: 0 });
  const q = `from=${new Date(at).toISOString()}&to=${new Date(at + 2000).toISOString()}`;
  const chart = (await (await app.request(`/veh-held/sensors/series?${q}`)).json()) as Series;
  expect(chart.points.at(-1)?.values[held.id]).toBe(0);
});

it('skips keyed messages that never carry a key to the newest one stored before key sets', async () => {
  const unit = async (id: string, n: number) => {
    const ident = `ident-${id}`;
    const t = (i: number) => new Date(Date.UTC(2026, 4, 16, 9) + i * 1000);
    await legacyUnits({ id, name: id, ident });
    const keys = ['engine.ignition.status', 'position.valid'];
    const [set] = await db
      .insert(paramKeys)
      .values({ ident, digest: digestOf(keys), keys })
      .returning();
    await db.insert(telemetry).values([
      ...[0, 1, 2].map((i) => ({ ident, at: t(i), rssi: 17 + i, odometerKm: 1234, satellites: 7 })),
      ...Array.from({ length: n }, (_, i) => ({
        ident,
        at: t(i + 3),
        rssi: 0,
        odometerKm: 0,
        satellites: 0,
        keysId: set?.id,
      })),
    ]);
    const read = await asked(async () => (await latestReadings(id)) ?? []);
    // One page holding every message evaluates from the first one: a single pass.
    const whole: PageReader = (u, _size, fixed) => readPage(u, 1_000_000, fixed);
    const pass = (await readingsOf([{ id, ident }], whole)).get(id) ?? [];
    return { ...read, pass, legacy: t(2).toISOString() };
  };
  const short = await unit('veh-legacy50', 50);
  const long = await unit('veh-legacy500', 500);
  for (const u of [short, long]) {
    expect(u.value).toEqual(u.pass);
    for (const key of ['signal', 'odometer', 'satellites'])
      expect(u.value.find((s) => s.key === key)?.at).toBe(u.legacy);
  }
  expect(long.statements).toBe(short.statements);
});

it('draws a window past the evaluated limit when no sensor reads prev(), as evaluating every message would', async () => {
  const ident = 'ident-thin';
  const t = (i: number) => new Date(Date.UTC(2026, 4, 17, 9) + i * 1000);
  await legacyUnits({ id: 'veh-thin', name: 'Thin', ident });
  await db.insert(telemetry).values(
    Array.from({ length: 300 }, (_, i) => ({
      ident,
      at: t(i),
      valid: i % 3 !== 0,
      speedKmh: i % 50,
      acc: i % 2 === 0,
    })),
  );
  await db
    .insert(sensorChange)
    .values(Array.from({ length: 300 }, (_, i) => ({ ident, key: 'ain.0', at: t(i), value: i })));
  const twice = (await createSensor('veh-thin', {
    name: 'Twice',
    type: 'custom',
    formula: 'ain.0 * 2',
  })) as SensorDef;
  const q = `from=${t(0).toISOString()}&to=${t(299).toISOString()}`;
  const cap = limits.sensors.evaluateMessages;
  const points = limits.sensors.chartPoints;
  (limits.sensors as { chartPoints: number }).chartPoints = 20;
  (limits.sensors as { evaluateMessages: number }).evaluateMessages = 100;
  let chart: Series;
  try {
    const res = await app.request(`/veh-thin/sensors/series?${q}`);
    expect(res.status).toBe(200);
    chart = (await res.json()) as Series;
  } finally {
    (limits.sensors as { evaluateMessages: number }).evaluateMessages = cap;
    (limits.sensors as { chartPoints: number }).chartPoints = points;
  }
  // The export evaluates every message in the window; the chart's points are among its own.
  const { sensorSeries } = await import('../domain/ingest/series.js');
  const all = await sensorSeries('veh-thin', t(0).getTime(), t(299).getTime(), true);
  const every = new Map((all && 'points' in all ? all.points : []).map((p) => [p.at, p]));
  expect(every.size).toBe(300);
  expect(chart.points.length).toBeLessThanOrEqual(21);
  expect(chart.points[0]?.at).toBe(t(0).toISOString());
  expect(chart.points.at(-1)?.at).toBe(t(299).toISOString());
  for (const p of chart.points) expect(p).toEqual(every.get(p.at));
  expect(
    chart.points.every(
      (p) => p.values[twice.id] === ((Date.parse(p.at) - t(0).getTime()) / 1000) * 2,
    ),
  ).toBe(true);
  // The export lists every message, with a fix or without, and says when the window held more.
  const exportCap = limits.sensors.exportPoints;
  (limits.sensors as { exportPoints: number }).exportPoints = 50;
  try {
    const out = await sensorSeries('veh-thin', t(0).getTime(), t(299).getTime(), true);
    expect(out && 'points' in out && out.truncated).toBe(true);
    expect(out && 'points' in out && out.points.length).toBe(50);
  } finally {
    (limits.sensors as { exportPoints: number }).exportPoints = exportCap;
  }
  // A set reading prev() evaluates every message first, and refuses past the limit as before.
  await createSensor('veh-thin', { name: 'Step', type: 'custom', formula: 'ain.0 - prev(ain.0)' });
  (limits.sensors as { evaluateMessages: number }).evaluateMessages = 100;
  try {
    const res = await app.request(`/veh-thin/sensors/series?${q}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'this window holds more than 100 messages; narrow the window',
    });
  } finally {
    (limits.sensors as { evaluateMessages: number }).evaluateMessages = cap;
  }
});

it('draws a message without a fix as a point with no position, thinned or every one', async () => {
  const at = Date.UTC(2026, 4, 11, 9);
  const ident = 'ident-sky';
  await legacyUnits({ id: 'veh-sky', name: 'Garage', ident });
  await db.insert(telemetry).values(
    [true, false, false].map((valid, i) => ({
      ident,
      at: new Date(at + i * 60_000),
      valid,
      speedKmh: 10 + i,
      acc: true,
    })),
  );
  const q = `from=${new Date(at).toISOString()}&to=${new Date(at + 120_000).toISOString()}`;
  for (const every of ['', '&every=1']) {
    const chart = (await (
      await app.request(`/veh-sky/sensors/series?${q}${every}`)
    ).json()) as Series;
    expect(chart.points.map((p) => p.position === null)).toEqual([false, true, true]);
    expect(chart.points[2]?.values).toMatchObject({ ignition: 1 });
  }
  // A window with no fix at all still draws its values.
  const blind = `from=${new Date(at + 60_000).toISOString()}&to=${new Date(at + 120_000).toISOString()}`;
  const none = (await (await app.request(`/veh-sky/sensors/series?${blind}`)).json()) as Series;
  expect(none.points).toHaveLength(2);
});

it("says each charted sensor's type, icon and whether it reads on or off", async () => {
  const q = `from=${new Date(T0).toISOString()}&to=${new Date(T0 + 60_000).toISOString()}`;
  const chart = (await (await app.request(`/veh-1/sensors/series?${q}`)).json()) as {
    sensors: { key: string; type: string; icon: string; digital: boolean }[];
  };
  expect(chart.sensors.find((s) => s.key === 'ignition')).toMatchObject({
    type: 'ignition',
    icon: 'key',
    digital: true,
  });
  expect(chart.sensors.find((s) => s.key === 'speed')).toMatchObject({
    type: 'system',
    icon: 'gauge',
    digital: false,
  });
});
