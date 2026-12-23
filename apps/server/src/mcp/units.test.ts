// The MCP boundary speaks the units of the person who owns the key: answers and inputs are in
// their units, while the stored domain values stay metric. A key with no owner gets the defaults.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import type { ApiKey } from '../db/schema.js';

const { db } = await import('../db/client.js');
const {
  alert,
  alertFiring,
  dashboard,
  event,
  interval,
  savedReport,
  sensor,
  telemetry,
  user,
  vehicle,
} = await import('../db/schema.js');
const { keyCeiling } = await import('../access/apikey.js');
const { createFleetMcpServer } = await import('./server.js');

const NOW = Date.now();
const KM_PER_MILE = 1.609344;

await db.insert(user).values([
  {
    id: 'u-km',
    email: 'km@example.com',
    name: 'Kim Metric',
    role: 'owner',
    passwordHash: 'x',
    measurement: null,
  },
  {
    id: 'u-mi',
    email: 'mi@example.com',
    name: 'Mia Miles',
    role: 'owner',
    passwordHash: 'x',
    measurement: { speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' },
  },
  {
    id: 'u-c',
    email: 'c@example.com',
    name: 'Celsius',
    role: 'owner',
    passwordHash: 'x',
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
  },
]);

await db.insert(vehicle).values({
  id: 'v1',
  ident: 'cam-1',
  name: 'Van A',
  plate: 'AA-01',
  lat: 10,
  lon: 20,
  speedKmh: 100,
  odometerKm: 16.09344,
  acc: true,
  lastSeenAt: new Date(NOW),
  connected: true,
});
await db.insert(sensor).values({
  vehicleId: 'v1',
  id: 'temp',
  position: 10,
  name: 'Temp',
  type: 'custom',
  formula: 'position.speed',
  unit: '°F',
  icon: 'thermometer',
  shown: true,
});
await db.insert(telemetry).values({
  ident: 'cam-1',
  at: new Date(NOW),
  lat: 10,
  lon: 20,
  speedKmh: 100,
  acc: true,
});
await db.insert(interval).values({
  id: 'i-1',
  vehicleId: 'v1',
  type: 'trip',
  begin: new Date('2026-03-02T08:00:00.000Z'),
  end: new Date('2026-03-02T09:00:00.000Z'),
  metrics: { distance: 16.09344, maxSpeed: 88.51392 },
});

const keyFor = (ownerUserId: string | null, id: string): ApiKey => ({
  id,
  name: `${id} key`,
  role: 'owner',
  prefix: 'fsk_abcdefgh',
  hash: `hash-${id}`,
  ownerUserId,
  createdBy: 'Owner',
  createdAt: new Date(0),
  lastUsedAt: null,
  revokedAt: null,
  ranges: [],
  countries: [],
  countriesSeen: [],
  noticesDue: [],
  actions: keyCeiling('owner'),
  expiresAt: null,
});

async function connect(key: ApiKey): Promise<Client> {
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer({ key }).connect(serverSide),
  ]);
  return client;
}

type Called = {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const call = (client: Client, name: string, args: Record<string, unknown> = {}) =>
  client.callTool({ name, arguments: args }) as Promise<Called>;
const data = (answer: Called) => answer.structuredContent ?? {};

it('reads the same trip in km/h and mph for two owners, with units and no metric suffix', async () => {
  const km = await call(await connect(keyFor('u-km', 'k-km')), 'list_trips', {
    unitId: 'v1',
    day: '2026-03-02',
  });
  const mi = await call(await connect(keyFor('u-mi', 'k-mi')), 'list_trips', {
    unitId: 'v1',
    day: '2026-03-02',
  });
  const kmRow = (data(km).rows as Record<string, unknown>[])[0]!;
  const miRow = (data(mi).rows as Record<string, unknown>[])[0]!;
  expect(kmRow).toMatchObject({ distance: 16.09344, maxSpeed: 88.51392 });
  expect(kmRow).not.toHaveProperty('distanceKm');
  expect(kmRow).not.toHaveProperty('maxSpeedKmh');
  expect(miRow.distance).toBeCloseTo(10, 10);
  expect(miRow.maxSpeed).toBeCloseTo(55, 10);
  expect(miRow).not.toHaveProperty('distanceKm');
  expect(data(km).units).toEqual({ speed: 'km/h', distance: 'km' });
  expect(data(mi).units).toEqual({ speed: 'mph', distance: 'mi' });
});

it('reads a unit and a sensor reading in the owner units', async () => {
  const km = await call(await connect(keyFor('u-km', 'k-km2')), 'list_units', {});
  const mi = await call(await connect(keyFor('u-mi', 'k-mi2')), 'list_units', {});
  const kmRow = (data(km).rows as Record<string, unknown>[])[0]!;
  const miRow = (data(mi).rows as Record<string, unknown>[])[0]!;
  expect(kmRow).toMatchObject({ odometer: 16.09344, position: { speed: 100 } });
  expect(kmRow).not.toHaveProperty('odometerKm');
  expect(miRow.odometer).toBeCloseTo(10, 10);
  expect((miRow.position as { speed: number }).speed).toBe(62.14);
  expect(data(mi).units).toEqual({ speed: 'mph', distance: 'mi' });

  const c = await call(await connect(keyFor('u-c', 'k-c')), 'read_sensors', { unitId: 'v1' });
  const cTemp = (data(c).readings as Record<string, unknown>[]).find((one) => one.key === 'temp');
  expect(cTemp?.raw).toBe(37.78);
  expect(cTemp).toMatchObject({ unit: '°C', value: '37.8 °C' });
  expect(data(c).units).toMatchObject({ speed: 'km/h', temperature: '°C' });

  const miSensors = await call(await connect(keyFor('u-mi', 'k-mi3')), 'read_sensors', {
    unitId: 'v1',
  });
  const miTemp = (data(miSensors).readings as Record<string, unknown>[]).find(
    (one) => one.key === 'temp',
  );
  expect(miTemp).toMatchObject({ raw: 100, unit: '°F', value: '100 °F' });
  const miSpeed = (data(miSensors).readings as Record<string, unknown>[]).find(
    (one) => one.key === 'speed',
  );
  expect(miSpeed).toMatchObject({ unit: 'mph', value: '62 mph' });
  expect(miSpeed?.raw).toBe(62.14);
});

it('honours renamed fields in fields, dotted paths included', async () => {
  const mi = await connect(keyFor('u-mi', 'k-fields'));
  const units = await call(mi, 'list_units', {
    fields: ['id', 'odometer', 'distanceToday', 'trip.settings.moving', 'trip.settings.least'],
  });
  const unit = (data(units).rows as Record<string, unknown>[])[0]!;
  expect(unit.id).toBe('v1');
  expect(unit.odometer).toBeCloseTo(10, 10);
  expect(unit.distanceToday).toBe(0);
  expect(Object.keys((unit.trip as { settings: object }).settings).sort()).toEqual([
    'least',
    'moving',
  ]);
  expect(unit).not.toHaveProperty('odometerKm');
  expect(unit).not.toHaveProperty('distanceTodayKm');
  expect(data(units).units).toEqual({ speed: 'mph', distance: 'mi' });

  const trips = await call(mi, 'list_trips', {
    unitId: 'v1',
    day: '2026-03-02',
    fields: ['id', 'distance', 'maxSpeed', 'avgSpeed'],
  });
  const trip = (data(trips).rows as Record<string, unknown>[])[0]!;
  expect(Object.keys(trip).sort()).toEqual(['avgSpeed', 'distance', 'id', 'maxSpeed']);
  expect(trip.distance).toBeCloseTo(10, 10);
  expect(trip.maxSpeed).toBeCloseTo(55, 10);
  expect(data(trips).units).toEqual({ speed: 'mph', distance: 'mi' });

  const near = await call(mi, 'find_nearest_units', {
    lat: 10,
    lon: 20,
    fields: ['id', 'distance'],
  });
  const first = (data(near).rows as Record<string, unknown>[])[0]!;
  expect(Object.keys(first).sort()).toEqual(['distance', 'id']);
  expect(first.distance).toBe(0);
  expect(data(near).units).toEqual({ distance: 'mi' });
});

it('rounds converted trip figures to two decimals while metric answers stay unchanged', async () => {
  await db.insert(interval).values({
    id: 'i-2',
    vehicleId: 'v1',
    type: 'trip',
    begin: new Date('2026-03-03T08:00:00.000Z'),
    end: new Date('2026-03-03T09:00:00.000Z'),
    metrics: { distance: 37.1, maxSpeed: 68 },
  });
  const mi = await connect(keyFor('u-mi', 'k-round'));
  const km = await connect(keyFor('u-km', 'k-round-km'));
  const day = { unitId: 'v1', day: '2026-03-03' };
  const miAnswer = await call(mi, 'list_trips', day);
  const miRow = (data(miAnswer).rows as Record<string, unknown>[])[0]!;
  expect(miRow.distance).toBe(23.05);
  expect(miRow.maxSpeed).toBe(42.25);

  const kmAnswer = await call(km, 'list_trips', day);
  const kmRow = (data(kmAnswer).rows as Record<string, unknown>[])[0]!;
  expect(kmRow.distance).toBe(37.1);
  expect(kmRow.maxSpeed).toBe(68);
});

it('saves an alert at 55 mph as 88.51392 km/h and reads it back at 55 mph', async () => {
  const client = await connect(keyFor('u-mi', 'k-alert'));
  const made = await call(client, 'save_alert', {
    name: 'Fast',
    level: 'high',
    trigger: { kind: 'speed', test: 'above', above: 55 },
    actions: [{ kind: 'task', assignee: null, note: '{speed}' }],
  });
  expect(made.isError).toBeUndefined();
  expect((data(made).trigger as { above: number }).above).toBeCloseTo(55, 10);
  expect(data(made).units).toEqual({ unitIds: [], groupIds: [] });

  const stored = (await db.select().from(alert)).find((row) => row.name === 'Fast');
  const storedTrigger = stored?.trigger as { above: number } | undefined;
  expect(storedTrigger?.above).toBeCloseTo(55 * KM_PER_MILE, 10);
  expect(storedTrigger?.above).toBeCloseTo(88.51392, 10);

  const listed = await call(client, 'list_alerts', {});
  const row = (data(listed).rows as Record<string, unknown>[]).find((one) => one.name === 'Fast');
  expect(row).toMatchObject({ trigger: { kind: 'speed' } });
  expect((row?.trigger as { above: number } | undefined)?.above).toBeCloseTo(55, 10);
  expect(row?.units).toEqual({ unitIds: [], groupIds: [] });
  expect(data(listed).units).toEqual({ speed: 'mph' });
});

it('converts report filters in and out, and converts report columns and cells', async () => {
  const mi = await connect(keyFor('u-mi', 'k-rep'));
  const spec = {
    source: 'trips',
    filter: [{ field: 'distanceKm', op: '>', value: 10 }],
    groupBy: [{ field: 'unitId' }],
    metrics: [{ field: 'distanceKm', agg: 'sum' }],
    columns: ['unit', 'distanceKm'],
  };
  const saved = await call(mi, 'save_report', { name: 'Far trips', spec });
  expect(saved.isError).toBeUndefined();
  expect((data(saved).spec as { filter: { value: number }[] }).filter[0]?.value).toBe(10);
  const stored = (await db.select().from(savedReport)).find((row) => row.name === 'Far trips');
  const storedFilter = (stored?.query as { filter: { value: number }[] } | undefined)?.filter[0];
  expect(storedFilter?.value).toBeCloseTo(10 * KM_PER_MILE, 10);

  const listed = await call(mi, 'list_saved_reports', {});
  const row = (data(listed).rows as Record<string, unknown>[]).find(
    (one) => one.name === 'Far trips',
  ) as { spec: { filter: { value: number }[] } };
  expect(row.spec.filter[0]?.value).toBe(10);
  expect(data(listed).units).toEqual({ distance: 'mi' });

  const ran = await call(mi, 'run_report', {
    spec: { ...spec, filter: [{ field: 'distanceKm', op: '>', value: 9 }] },
    from: '2026-03-02',
    to: '2026-03-02',
    unitIds: ['v1'],
  });
  expect(ran.isError).toBeUndefined();
  const columns = data(ran).columns as { key: string; label: string }[];
  expect(columns).toEqual([
    expect.objectContaining({ key: 'unit', label: 'Unit' }),
    expect.objectContaining({ key: 'distance', label: 'Distance (mi)' }),
  ]);
  const rows = data(ran).rows as { unit: string; distance: number }[];
  expect(rows).toHaveLength(1);
  expect(rows[0]?.unit).toBe('Van A');
  expect(rows[0]?.distance).toBe(10);
  expect(data(ran).units).toEqual({ distance: 'mi' });

  const excluded = await call(mi, 'run_report', {
    spec: { ...spec, filter: [{ field: 'distanceKm', op: '>', value: 11 }] },
    from: '2026-03-02',
    to: '2026-03-02',
    unitIds: ['v1'],
  });
  expect(data(excluded).rows).toEqual([]);

  const km = await connect(keyFor('u-km', 'k-rep-km'));
  const metric = await call(km, 'run_report', {
    spec: { ...spec, filter: [{ field: 'distanceKm', op: '>', value: 15 }] },
    from: '2026-03-02',
    to: '2026-03-02',
    unitIds: ['v1'],
  });
  expect(metric.isError).toBeUndefined();
  expect(data(metric).rows).toEqual([{ unit: 'Van A', distance: 16.1 }]);
  expect((data(metric).columns as { label: string }[])[1]?.label).toBe('Distance (km)');
});

it('gives a key without an owner the plain metric units and answers measurement in get_settings', async () => {
  const ownerless = await connect(keyFor(null, 'k-none'));
  const units = await call(ownerless, 'list_units', {});
  expect(data(units).units).toEqual({ speed: 'km/h', distance: 'km' });
  expect((data(units).rows as Record<string, unknown>[])[0]).toMatchObject({
    odometer: 16.09344,
    position: { speed: 100 },
  });

  const settings = await call(ownerless, 'get_settings', {});
  expect(data(settings).measurement).toEqual({
    speed: 'kmh',
    distance: 'km',
    volume: 'l',
    temperature: 'c',
  });
  expect(settings.content[0]?.text).toContain('Every tool answers and takes values in these units');

  const mi = await connect(keyFor('u-mi', 'k-set'));
  const miSettings = await call(mi, 'get_settings', {});
  expect(data(miSettings).measurement).toEqual({
    speed: 'mph',
    distance: 'mi',
    volume: 'gal',
    temperature: 'f',
  });
  expect(miSettings.content[0]?.text).toContain('speed mph');
});

it('keeps dryRun working for an owned key', async () => {
  const mi = await connect(keyFor('u-mi', 'k-dry'));
  const dry = await call(mi, 'save_alert', {
    name: 'Rehearsed',
    level: 'low',
    trigger: { kind: 'speed', test: 'above', above: 55 },
    actions: [{ kind: 'task', assignee: null, note: '' }],
    dryRun: true,
  });
  expect(dry.isError).toBeUndefined();
  expect(data(dry)).toMatchObject({ dryRun: true });
  expect((data(dry).trigger as { above: number }).above).toBeCloseTo(55, 10);
  expect(dry.content[0]?.text).toMatch(/^Dry run, nothing written/);
  expect((await db.select().from(alert)).some((row) => row.name === 'Rehearsed')).toBe(false);
});

it('converts trip settings in and out and names range limits in the owner units', async () => {
  const mi = await connect(keyFor('u-mi', 'k-trip'));
  const changed = await call(mi, 'update_unit', {
    unitId: 'v1',
    trip: { moving: 3, least: 0.5 },
  });
  expect(changed.isError).toBeUndefined();
  const stored = (await db.select().from(vehicle)).find((row) => row.id === 'v1');
  const trip = stored?.trip as { movingKmh: number; leastKm: number } | undefined;
  expect(trip?.movingKmh).toBeCloseTo(3 * KM_PER_MILE, 10);
  expect(trip?.leastKm).toBeCloseTo(0.5 * KM_PER_MILE, 10);

  const unit = await call(mi, 'get_unit', { unitId: 'v1' });
  const settings = (data(unit).unit as { trip: { settings: Record<string, unknown> } }).trip
    .settings;
  expect(settings.moving).toBeCloseTo(3, 10);
  expect(settings.least).toBeCloseTo(0.5, 10);
  expect(settings).not.toHaveProperty('movingKmh');

  const refused = await call(mi, 'update_unit', { unitId: 'v1', trip: { moving: 40 } });
  expect(refused.isError).toBe(true);
  const error = data(refused).error as string;
  expect(error).toContain('trip.moving');
  expect(error).toContain('from 0.622 to 31.068 mph');
  expect(error).not.toContain('Kmh');
  const refusedLeast = await call(mi, 'update_unit', { unitId: 'v1', trip: { least: 100 } });
  expect(refusedLeast.isError).toBe(true);
  expect(data(refusedLeast).error).toContain('from 0 to 62.137 mi');

  const km = await connect(keyFor('u-km', 'k-trip-km'));
  await call(km, 'update_unit', { unitId: 'v1', trip: { moving: 5, least: 0.5 } });
  const read = await call(mi, 'get_unit', { unitId: 'v1' });
  const readSettings = (data(read).unit as { trip: { settings: Record<string, unknown> } }).trip
    .settings;
  expect(readSettings.moving).toBeCloseTo(5 / KM_PER_MILE, 12);
  expect(readSettings.least).toBeCloseTo(0.5 / KM_PER_MILE, 12);
  const saved = await call(mi, 'update_unit', {
    unitId: 'v1',
    trip: { moving: readSettings.moving, least: readSettings.least },
  });
  expect(saved.isError).toBeUndefined();
  const after = (await db.select().from(vehicle)).find((row) => row.id === 'v1')?.trip as
    | { movingKmh: number; leastKm: number }
    | undefined;
  expect(Math.abs((after?.movingKmh ?? 0) - 5)).toBeLessThan(1e-9);
  expect(Math.abs((after?.leastKm ?? 0) - 0.5)).toBeLessThan(1e-9);
});

it('leaves sensor thresholds in the sensor own unit while converting speed bounds', async () => {
  const mi = await connect(keyFor('u-mi', 'k-sensor'));
  const made = await call(mi, 'save_alert', {
    name: 'Hot',
    level: 'high',
    trigger: { kind: 'sensor', sensor: 'Temp', test: 'above', above: 30 },
    actions: [{ kind: 'task', assignee: null, note: '' }],
  });
  expect(made.isError).toBeUndefined();
  expect(data(made)).toMatchObject({ trigger: { kind: 'sensor', above: 30 } });
  expect(data(made).units).toEqual({ unitIds: [], groupIds: [] });
  const stored = (await db.select().from(alert)).find((row) => row.name === 'Hot');
  expect((stored?.trigger as { above: number } | undefined)?.above).toBe(30);
});

it('converts a dashboard widget answer too', async () => {
  const mi = await connect(keyFor('u-mi', 'k-dash'));
  const definition = {
    parameters: { from: '2026-03-02', to: '2026-03-02' },
    widgets: [
      {
        id: 'w1',
        layout: { x: 0, y: 0, w: 6, h: 4 },
        query: {
          source: 'trips',
          filter: [{ field: 'distanceKm', op: '>', value: 9 }],
          metrics: [{ field: 'distanceKm', agg: 'sum' }],
        },
        view: { kind: 'table' },
      },
    ],
  };
  const made = await call(mi, 'save_dashboard', { name: 'Miles', definition });
  expect(made.isError).toBeUndefined();
  const ran = await call(mi, 'run_dashboard', { dashboardId: data(made).id });
  const widget = (
    data(ran).widgets as {
      answer?: { rows: unknown[]; columns: { key: string; label: string }[]; units?: unknown };
    }[]
  )[0]!;
  const rows = widget.answer?.rows as { distance: number }[] | undefined;
  expect(rows?.[0]?.distance).toBe(10);
  expect(widget.answer?.columns[0]).toMatchObject({ key: 'distance', label: 'Distance (mi)' });
  expect(widget.answer?.units).toEqual({ distance: 'mi' });
  expect(data(ran).units).toEqual({ distance: 'mi' });
});

it('round-trips a dashboard definition through mile filters without converting twice', async () => {
  const mi = await connect(keyFor('u-mi', 'k-dash-round'));
  const definition = {
    parameters: { from: '2026-03-02', to: '2026-03-02' },
    widgets: [
      {
        id: 'w1',
        layout: { x: 0, y: 0, w: 6, h: 4 },
        query: {
          source: 'trips',
          filter: [{ field: 'distanceKm', op: '>', value: 9 }],
          metrics: [{ field: 'distanceKm', agg: 'sum' }],
        },
        view: { kind: 'table' },
      },
    ],
  };
  type Filter = { field: string; op?: string; value: number };
  type Held = { cards: { config: { widget: { query: { filter: Filter[] } } } }[] };
  const filterOf = (screen: unknown): Filter | undefined =>
    (screen as Held).cards[0]?.config.widget.query.filter[0];

  const made = await call(mi, 'save_dashboard', { name: 'Mile filters', definition });
  expect(made.isError).toBeUndefined();
  const id = String(data(made).id);
  const stored = (await db.select().from(dashboard)).find((row) => row.id === id);
  expect(filterOf(stored?.definition)?.field).toBe('distanceKm');
  expect(filterOf(stored?.definition)?.value).toBeCloseTo(9 * KM_PER_MILE, 10);

  const read = await call(mi, 'list_dashboards', { dashboardId: id });
  expect(read.isError).toBeUndefined();
  expect(data(read).units).toEqual({ distance: 'mi' });
  const readFilter = filterOf(data(read).definition);
  expect(readFilter).toMatchObject({ field: 'distanceKm', op: '>' });
  expect(readFilter?.value).toBeCloseTo(9, 10);

  const changed = await call(mi, 'update_dashboard', {
    dashboardId: id,
    version: data(read).version,
    definition: data(read).definition,
  });
  expect(changed.isError).toBeUndefined();
  const after = (await db.select().from(dashboard)).find((row) => row.id === id);
  expect(filterOf(after?.definition)?.field).toBe('distanceKm');
  expect(filterOf(after?.definition)?.value).toBeCloseTo(9 * KM_PER_MILE, 10);

  const again = await call(mi, 'list_dashboards', { dashboardId: id });
  expect(filterOf(data(again).definition)?.value).toBeCloseTo(9, 10);
});

it('alert_firings narrows fields after conversion and keeps its units', async () => {
  const mi = await connect(keyFor('u-mi', 'k-narrow'));
  await db.insert(alertFiring).values({
    id: 'f-max',
    alertId: null,
    alertName: 'Fast',
    level: 'high',
    vehicleId: 'v1',
    unitName: 'Van A',
    key: 'f-max',
    at: new Date(NOW),
    edge: 'start',
    trigger: { maxSpeed: 88.51392, distance: 16.09344 },
    status: 'fired',
  });
  const firings = await call(mi, 'alert_firings', {
    fields: ['unitName', 'trigger.maxSpeed'],
  });
  expect((data(firings).rows as Record<string, unknown>[])[0]).toMatchObject({
    unitName: 'Van A',
    trigger: { maxSpeed: 55 },
  });
  expect(data(firings).units).toEqual({ speed: 'mph' });
});

it('list_alerts and list_saved_reports narrow fields after conversion, keeping units', async () => {
  const mi = await connect(keyFor('u-mi', 'k-narrow-nested'));
  const km = await connect(keyFor('u-km', 'k-narrow-km'));
  const made = await call(km, 'save_alert', {
    name: 'Ninety',
    level: 'high',
    trigger: { kind: 'speed', test: 'above', above: 90 },
    actions: [{ kind: 'task', assignee: null, note: '' }],
  });
  expect(made.isError).toBeUndefined();
  const alerts = await call(mi, 'list_alerts', { fields: ['id', 'trigger.above'] });
  const alertRow = (data(alerts).rows as Record<string, unknown>[]).find(
    (one) => one.id === data(made).id,
  ) as { trigger: { above: number } } | undefined;
  expect(alertRow?.trigger.above).toBeCloseTo(90 / KM_PER_MILE, 10);
  expect(alertRow?.trigger.above).not.toBe(90);
  expect(data(alerts).units).toEqual({ speed: 'mph' });

  const saved = await call(mi, 'save_report', {
    name: 'Narrow spec',
    spec: {
      source: 'trips',
      filter: [{ field: 'distanceKm', op: '>', value: 10 }],
    },
  });
  expect(saved.isError).toBeUndefined();
  const listed = await call(mi, 'list_saved_reports', { fields: ['id', 'spec.filter'] });
  const reportRow = (data(listed).rows as Record<string, unknown>[]).find(
    (one) => one.id === data(saved).id,
  ) as { spec: { filter: { value: number }[] } } | undefined;
  expect(reportRow?.spec.filter[0]?.value).toBe(10);
  expect(data(listed).units).toEqual({ distance: 'mi' });
});

it('converts numeric string filter values both ways and keeps them strings', async () => {
  const mi = await connect(keyFor('u-mi', 'k-string-filter'));
  const made = await call(mi, 'save_report', {
    name: 'String filter',
    spec: {
      source: 'trips',
      filter: [
        { field: 'distanceKm', op: '>', value: '10' },
        { field: 'distanceKm', op: 'in', value: ['20', 'not-a-number'] },
        { field: 'maxSpeedKmh', op: '>', value: '50' },
      ],
    },
  });
  expect(made.isError).toBeUndefined();
  const output = (data(made).spec as { filter: { value: unknown }[] }).filter;
  expect(output.map((one) => one.value)).toEqual(['10', ['20', 'not-a-number'], '50']);

  const stored = (await db.select().from(savedReport)).find((row) => row.name === 'String filter');
  const storedFilter = (stored?.query as { filter: { value: unknown }[] } | undefined)?.filter;
  expect(storedFilter?.map((one) => one.value)).toEqual([
    String(10 * KM_PER_MILE),
    [String(20 * KM_PER_MILE), 'not-a-number'],
    String(50 * KM_PER_MILE),
  ]);
});

it('converts event speeds for list_events and get_event', async () => {
  await db.insert(event).values({
    id: 'ev-speed',
    key: 'ev-speed',
    ident: 'cam-1',
    vehicleId: 'v1',
    type: 'overspeed',
    severity: 3,
    occurredAt: new Date(NOW),
    receivedAt: new Date(NOW),
    onBoard: true,
    speedKmh: 80,
  });
  const mi = await connect(keyFor('u-mi', 'k-events'));
  const listed = await call(mi, 'list_events', { unit: 'v1' });
  const row = (data(listed).rows as { event: { position: { speed: number } } }[]).find(
    (one) => one.event && (one.event as { id?: string }).id === 'ev-speed',
  );
  expect(row?.event.position.speed).toBe(49.71);
  expect(data(listed).units).toEqual({ speed: 'mph' });

  const one = await call(mi, 'get_event', { eventId: 'ev-speed' });
  expect((data(one).event as { position: { speed: number } }).position.speed).toBe(49.71);
  expect(data(one).units).toEqual({ speed: 'mph' });
});
