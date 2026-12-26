// Pins the report routes to the console's contract: the templates an install keeps, read from
// whatever shape a row was saved in, and runs by id or spec over a window and a scope. The canned
// bodies the console used to send still run, and are checked against exact display values.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db, rawQuery } = await import('../db/client.js');
const { deps } = await import('../ports/index.js');
const {
  event,
  interval,
  driver,
  driverAssignment,
  driverGroup,
  driverGroupMember,
  media,
  savedReport,
  telemetry,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
  zone,
} = await import('../db/schema.js');
const { reports } = await import('./reports.js');
const { parseSpec, runSpec } = await import('../domain/dashboards/index.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const viewer: User = { ...owner, id: 'u2', email: 'v@example.com', name: 'Vee', role: 'viewer' };
await db.insert(user).values([owner, viewer]);

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', (c, next) => {
    c.set('user', who);
    return next();
  });
  app.route('/reports', reports);
  return app;
}

const app = appFor(owner);
const asViewer = appFor(viewer);

async function post(path: string, body: unknown, target = app) {
  return target.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

let made = 0;

async function addVehicle(
  id: string,
  name: string,
  patch: Partial<typeof vehicle.$inferInsert> = {},
) {
  await db.insert(vehicle).values({ id, ident: `cam-${id}`, name, ...patch });
}

async function addInterval(
  vehicleId: string,
  type: 'trip' | 'idle',
  begin: string,
  end: string,
  distance = 0,
  maxSpeed = 0,
) {
  made += 1;
  await db.insert(interval).values({
    id: `int-${made}`,
    vehicleId,
    type,
    begin: new Date(begin),
    end: new Date(end),
    metrics: { distance, maxSpeed },
  });
}

async function addEvent(vehicleId: string, ident: string, occurredAt: string) {
  made += 1;
  const id = `ev-${made}`;
  await db.insert(event).values({
    id,
    key: `key-${id}`,
    ident,
    vehicleId,
    type: 'harsh_brake',
    severity: 1,
    occurredAt: new Date(occurredAt),
    receivedAt: new Date(occurredAt),
  });
}

async function addMedia(vehicleId: string, ident: string, startedAt: string, sizeBytes: number) {
  made += 1;
  const id = `me-${made}`;
  await db.insert(media).values({
    id,
    key: `media/${id}`,
    ident,
    vehicleId,
    kind: 'clip',
    status: 'ready',
    startedAt: new Date(startedAt),
    sizeBytes,
    storageKey: `${id}.mp4`,
  });
}

async function addFix(ident: string, at: string) {
  await db.insert(telemetry).values({ ident, at: new Date(at) });
}

type Result = {
  columns: { key: string; label: string; align?: 'right' }[];
  rows: Record<string, string | number>[];
  totals: Record<string, string | number> | null;
  ranAt: string;
};

async function run(body: unknown, target = app): Promise<Result> {
  const res = await post('/reports/run', body, target);
  if (!res.ok) throw new Error(`Report ${res.status}: ${await res.text()}`);
  return (await res.json()) as Result;
}

const base = {
  template: 'trips',
  from: '2026-01-05',
  to: '2026-01-05',
  unitIds: [] as string[],
  groupBy: 'unit',
  columns: [] as string[],
};

it('hands the builder its sources, aggregations and views', async () => {
  const answer = await app.request('/reports/fields');
  expect(answer.status).toBe(200);
  const body = (await answer.json()) as {
    sources: { source: string; fields: { key: string }[] }[];
    aggs: string[];
    views: string[];
    limits: { widgets: number };
  };
  expect(body.sources.map((one) => one.source)).toContain('trips');
  expect(body.sources[0]?.fields.some((field) => field.key === 'distanceKm')).toBe(true);
  expect(body.aggs).toContain('countDistinct');
  expect(body.views).toContain('pie');
  expect(body.limits.widgets).toBeGreaterThan(0);
});

it('lists the three starter templates on a fresh install, as specs with no window', async () => {
  const res = await app.request('/reports/saved');
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    reports: { id: string; name: string; spec: Record<string, unknown> }[];
  };
  expect(body.reports.map((one) => one.id).sort()).toEqual([
    'camera_health',
    'trips',
    'utilization',
  ]);
  expect(body.reports.find((one) => one.id === 'utilization')).toMatchObject({
    name: 'Utilisation',
    spec: { source: 'trips', groupBy: [{ field: 'unitId' }], totals: true },
  });
  for (const one of body.reports) expect(one.spec).not.toHaveProperty('window');
  /// Migration 0010 moved the starter onto the camera status every unit answers with.
  expect(body.reports.find((one) => one.id === 'camera_health')?.spec.columns).toEqual(
    expect.arrayContaining(['cameraStatus', 'cameraReason']),
  );
});

it('seeds the starters once: a restart neither brings one back nor writes over an edit', async () => {
  const { eq } = await import('drizzle-orm');
  const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));
  await db.update(savedReport).set({ name: 'My trips' }).where(eq(savedReport.id, 'trips'));
  await db.delete(savedReport).where(eq(savedReport.id, 'camera_health'));

  /// What every start does: migrations already applied are not applied again.
  await deps().database.migrate();
  expect((await db.select().from(savedReport)).map((row) => row.id).sort()).toEqual([
    'trips',
    'utilization',
  ]);

  /// And the seed itself, run twice by hand, still writes over nothing.
  const sql = readFileSync(join(folder, '0000_init.sql'), 'utf8');
  for (const statement of sql.split('--> statement-breakpoint')) {
    if (statement.includes('INSERT INTO "saved_report"')) await rawQuery(statement);
  }
  const rows = await db.select().from(savedReport);
  expect(rows.map((row) => row.id).sort()).toEqual(['camera_health', 'trips', 'utilization']);
  expect(rows.find((row) => row.id === 'trips')?.name).toBe('My trips');
});

const kept = { source: 'units', columns: ['unit', 'plate'], sort: [{ by: 'unit' }] };

it('saves a template for an owner and refuses a viewer or a blank name', async () => {
  const res = await post('/reports/saved', { name: 'Mondays', spec: kept });
  expect(res.status).toBe(201);
  const body = (await res.json()) as {
    id: string;
    name: string;
    spec: unknown;
    lastRunAt: string | null;
  };
  expect(body.name).toBe('Mondays');
  expect(body.spec).toEqual(kept);
  expect(body.lastRunAt).toBeNull();
  expect(body.id).not.toBe('');

  const list = (await (await app.request('/reports/saved')).json()) as {
    reports: { id: string; name: string; spec: unknown }[];
  };
  expect(list.reports.find((row) => row.id === body.id)?.spec).toEqual(kept);

  const denied = await post('/reports/saved', { name: 'Mondays', spec: kept }, asViewer);
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({ error: 'not allowed: report.save' });

  expect((await post('/reports/saved', { name: '   ', spec: kept })).status).toBe(400);
  /// A window sent with a template is not kept: the template takes one from wherever it is shown.
  const windowed = await post('/reports/saved', {
    name: 'Windowed',
    spec: { ...kept, window: { from: '2026-01-01', to: '2026-01-02' } },
  });
  expect(((await windowed.json()) as { spec: unknown }).spec).toEqual(kept);
});

async function patch(path: string, body: unknown, target = app) {
  return target.request(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

it('renames a template or replaces its question, and refuses what would not run', async () => {
  const made = (await (await post('/reports/saved', { name: 'Draft', spec: kept })).json()) as {
    id: string;
  };
  const renamed = await patch(`/reports/saved/${made.id}`, { name: 'Fleet list' });
  expect(renamed.status).toBe(200);
  expect(await renamed.json()).toMatchObject({ name: 'Fleet list', spec: kept });

  const next = { source: 'units', columns: ['unit'], limit: 5 };
  const replaced = await patch(`/reports/saved/${made.id}`, { spec: next });
  expect(await replaced.json()).toMatchObject({ name: 'Fleet list', spec: next });

  const bad = await patch(`/reports/saved/${made.id}`, {
    spec: { source: 'units', columns: ['x'] },
  });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: 'no such column: x' });
  expect((await patch(`/reports/saved/${made.id}`, { name: ' ' })).status).toBe(400);
  expect((await patch('/reports/saved/nope', { name: 'x' })).status).toBe(404);
  expect((await patch(`/reports/saved/${made.id}`, { name: 'x' }, asViewer)).status).toBe(403);
});

it('reruns a saved group question against new membership without editing it', async () => {
  const { eq } = await import('drizzle-orm');
  await addVehicle('current-group-unit', 'Current group unit');
  await db.insert(driver).values([
    { id: 'current-initial', name: 'Initial member' },
    { id: 'current-added', name: 'Added member' },
  ]);
  await db.insert(driverGroup).values({ id: 'current-group', name: 'Current group' });
  await db.insert(driverGroupMember).values({
    groupId: 'current-group',
    driverId: 'current-initial',
  });
  await db.insert(driverAssignment).values([
    {
      id: 'current-initial-assignment',
      vehicleId: 'current-group-unit',
      driverId: 'current-initial',
      source: 'app',
      beganAt: new Date('2026-01-05T10:00:00Z'),
      endedAt: new Date('2026-01-05T10:30:00Z'),
    },
    {
      id: 'current-added-assignment',
      vehicleId: 'current-group-unit',
      driverId: 'current-added',
      source: 'app',
      beganAt: new Date('2026-01-05T11:00:00Z'),
      endedAt: new Date('2026-01-05T11:30:00Z'),
    },
  ]);
  await addInterval(
    'current-group-unit',
    'trip',
    '2026-01-05T09:00:00Z',
    '2026-01-05T12:00:00Z',
    20,
    80,
  );

  const question = {
    source: 'trips',
    columns: ['driverId', 'durationMin'],
    groupBy: ['driverId'],
    metrics: [{ field: 'durationMin', agg: 'sum' }],
    driverGroupIds: ['current-group'],
    sort: [{ by: 'driverId' }],
  };
  const created = await post('/reports/saved', { name: 'Current membership', spec: question });
  expect(created.status).toBe(201);
  const made = (await created.json()) as { id: string; spec: Record<string, unknown> };
  const ask = { reportId: made.id, from: '2026-01-05', to: '2026-01-05' };
  const storedSpec = async () =>
    (
      (await (await app.request('/reports/saved')).json()) as {
        reports: { id: string; spec: unknown }[];
      }
    ).reports.find((one) => one.id === made.id)?.spec;
  const persisted = await storedSpec();
  expect(persisted).toEqual(made.spec);
  expect((await run(ask)).rows).toEqual([{ driverId: 'current-initial', durationMin: 30 }]);
  await db.insert(driverGroupMember).values({
    groupId: 'current-group',
    driverId: 'current-added',
  });
  expect(await storedSpec()).toEqual(persisted);
  expect((await run(ask)).rows).toEqual([
    { driverId: 'current-added', durationMin: 30 },
    { driverId: 'current-initial', durationMin: 30 },
  ]);
  await db
    .update(driverGroup)
    .set({ deletedAt: new Date() })
    .where(eq(driverGroup.id, 'current-group'));
  expect(await storedSpec()).toEqual(persisted);
  expect((await run(ask)).rows).toEqual([]);
});

it('refuses every driver-field template to a viewer, even without explicit selectors', async () => {
  await addVehicle('private-driver-unit', 'Private driver unit');
  await db.insert(driver).values({ id: 'private-driver', name: 'Private Name' });
  await db.insert(driverAssignment).values({
    id: 'private-driver-assignment',
    vehicleId: 'private-driver-unit',
    driverId: 'private-driver',
    source: 'app',
    beganAt: new Date('2026-01-05T10:00:00Z'),
    endedAt: new Date('2026-01-05T10:30:00Z'),
  });
  await addInterval('private-driver-unit', 'trip', '2026-01-05T10:00:00Z', '2026-01-05T10:30:00Z');
  const question = {
    source: 'trips',
    // A stored selector supplies temporal attribution; the matrix independently covers the bare shape.
    driverIds: ['private-driver'],
    groupBy: [{ field: 'driverId' }],
    columns: ['driverId', 'durationMin'],
    metrics: [{ field: 'durationMin', agg: 'sum' }],
  };
  const window = { from: '2026-01-05', to: '2026-01-05', unitIds: ['private-driver-unit'] };
  const { driverIds: _selected, ...bareGrouping } = question;
  const direct = await post('/reports/run', { spec: bareGrouping, ...window }, asViewer);
  expect(direct.status).toBe(403);
  expect(await direct.json()).toEqual({ error: 'Driver selection needs drivers.read.' });
  expect((await run({ spec: question, ...window })).rows).toEqual([
    { driverId: 'private-driver', durationMin: 30 },
  ]);

  const made = await post('/reports/saved', { name: 'Private names', spec: question });
  expect(made.status).toBe(201);
  const { id } = (await made.json()) as { id: string };
  const stored = await post('/reports/run', { reportId: id, ...window }, asViewer);
  expect(stored.status).toBe(403);
  expect(await stored.json()).toEqual({ error: 'Driver selection needs drivers.read.' });
  expect((await run({ reportId: id, ...window })).rows).toEqual([
    { driverId: 'private-driver', durationMin: 30 },
  ]);
});

it('driver-scoped day reports keep the loader day, including interior health days', async () => {
  await addVehicle('v-driver-day-event', 'Driver day event');
  await addVehicle('v-driver-day-trip', 'Driver day trip');
  await addVehicle('v-driver-day-health', 'Driver day health');
  await db.insert(driver).values([
    { id: 'driver-day-event', name: 'Event Driver', status: 'active' },
    { id: 'driver-day-trip', name: 'Trip Driver', status: 'active' },
    { id: 'driver-day-health', name: 'Health Driver', status: 'active' },
  ]);
  await db.insert(driverAssignment).values([
    {
      id: 'driver-day-event-assignment',
      vehicleId: 'v-driver-day-event',
      driverId: 'driver-day-event',
      source: 'app',
      beganAt: new Date('2026-05-04T22:00:00Z'),
      endedAt: new Date('2026-05-04T23:00:00Z'),
    },
    {
      id: 'driver-day-trip-assignment',
      vehicleId: 'v-driver-day-trip',
      driverId: 'driver-day-trip',
      source: 'app',
      beganAt: new Date('2026-05-09T22:00:00Z'),
      endedAt: new Date('2026-05-10T02:00:00Z'),
    },
    {
      id: 'driver-day-health-assignment',
      vehicleId: 'v-driver-day-health',
      driverId: 'driver-day-health',
      source: 'app',
      beganAt: new Date('2026-05-04T20:00:00Z'),
      endedAt: new Date('2026-05-08T00:00:00Z'),
    },
  ]);
  await addEvent('v-driver-day-event', 'cam-v-driver-day-event', '2026-05-04T22:30:00Z');
  await addInterval(
    'v-driver-day-trip',
    'trip',
    '2026-05-09T23:00:00Z',
    '2026-05-10T01:00:00Z',
    10,
    50,
  );
  await addFix('cam-v-driver-day-health', '2026-05-04T22:30:00Z');
  await addFix('cam-v-driver-day-health', '2026-05-06T22:30:00Z');
  await addFix('cam-v-driver-day-health', '2026-05-06T23:30:00Z');

  const kyiv = appFor({
    ...owner,
    id: 'u-driver-day-kyiv',
    email: 'driver-day-kyiv@example.com',
    timezone: 'Europe/Kyiv',
  });
  const eventBody = (driverIds?: string[]) => ({
    spec: {
      source: 'events',
      groupBy: [{ field: 'day' }],
      columns: ['day', 'events'],
      metrics: [{ field: 'events', agg: 'sum' }],
      dense: true,
      ...(driverIds ? { driverIds } : {}),
    },
    from: '2026-05-05',
    to: '2026-05-05',
    unitIds: ['v-driver-day-event'],
  });
  expect((await run(eventBody(), kyiv)).rows).toEqual([{ day: '2026-05-05', events: 1 }]);
  expect((await run(eventBody(['driver-day-event']), kyiv)).rows).toEqual([
    { day: '2026-05-05', events: 1 },
  ]);

  const tripBody = (driverIds?: string[]) => ({
    spec: {
      source: 'trips',
      groupBy: [{ field: 'day' }],
      columns: ['day', 'durationMin'],
      metrics: [{ field: 'durationMin', agg: 'sum' }],
      ...(driverIds ? { driverIds } : {}),
    },
    from: '2026-05-10',
    to: '2026-05-10',
    unitIds: ['v-driver-day-trip'],
  });
  expect((await run(tripBody())).rows).toEqual([{ day: '2026-05-10', durationMin: 60 }]);
  expect((await run(tripBody(['driver-day-trip']))).rows).toEqual([
    { day: '2026-05-10', durationMin: 60 },
  ]);

  const healthBody = (driverIds?: string[]) => ({
    spec: {
      source: 'health',
      groupBy: [{ field: 'day' }],
      columns: ['day', 'onlineHours'],
      metrics: [{ field: 'onlineHours', agg: 'sum' }],
      dense: true,
      ...(driverIds ? { driverIds } : {}),
    },
    from: '2026-05-05',
    to: '2026-05-07',
    unitIds: ['v-driver-day-health'],
  });
  const days = [
    { day: '2026-05-05', onlineHours: 1 },
    { day: '2026-05-06', onlineHours: 0 },
    { day: '2026-05-07', onlineHours: 2 },
  ];
  expect((await run(healthBody(), kyiv)).rows).toEqual(days);
  expect((await run(healthBody(['driver-day-health']), kyiv)).rows).toEqual(days);
});

it('attributes only the clipped overnight interval to the driver inside the window', async () => {
  await addVehicle('overnight-unit', 'Overnight unit');
  await db.insert(driver).values([
    { id: 'overnight-outgoing', name: 'Outgoing' },
    { id: 'overnight-incoming', name: 'Incoming' },
  ]);
  await db.insert(driverAssignment).values([
    {
      id: 'overnight-outgoing-assignment',
      vehicleId: 'overnight-unit',
      driverId: 'overnight-outgoing',
      source: 'app',
      beganAt: new Date('2026-05-04T22:00:00Z'),
      endedAt: new Date('2026-05-05T00:00:00Z'),
    },
    {
      id: 'overnight-incoming-assignment',
      vehicleId: 'overnight-unit',
      driverId: 'overnight-incoming',
      source: 'app',
      beganAt: new Date('2026-05-05T00:00:00Z'),
      endedAt: new Date('2026-05-05T02:00:00Z'),
    },
  ]);
  await addInterval('overnight-unit', 'trip', '2026-05-04T23:00:00Z', '2026-05-05T01:00:00Z', 80);
  await addInterval('overnight-unit', 'idle', '2026-05-04T23:30:00Z', '2026-05-05T00:30:00Z');
  await db.insert(zone).values({
    id: '00000000-0000-4000-8000-000000000780',
    name: 'Overnight depot',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 300,
    colour: '#336699',
    createdAt: new Date('2026-05-01T00:00:00Z'),
    updatedAt: new Date('2026-05-01T00:00:00Z'),
  });
  await db.insert(interval).values([
    {
      id: 'overnight-stop',
      vehicleId: 'overnight-unit',
      type: 'stop',
      begin: new Date('2026-05-04T23:00:00Z'),
      end: new Date('2026-05-05T01:00:00Z'),
      metrics: {},
    },
    {
      id: 'overnight-visit',
      vehicleId: 'overnight-unit',
      type: 'geofence-visit',
      partitionKey: '00000000-0000-4000-8000-000000000780',
      begin: new Date('2026-05-04T23:00:00Z'),
      end: new Date('2026-05-05T01:00:00Z'),
      metrics: {},
    },
  ]);

  const report = async (
    source: 'trips' | 'stops' | 'zoneVisits',
    metrics: Record<string, unknown>[],
    from: string,
    driverIds?: string[],
  ) =>
    (
      await run({
        spec: {
          source,
          groupBy: ['driverId'],
          metrics,
          ...(source === 'trips' ? { filter: [{ field: 'kind', op: '=', value: 'trip' }] } : {}),
          ...(driverIds ? { driverIds } : {}),
        },
        from,
        to: from,
        unitIds: ['overnight-unit'],
      })
    ).rows;
  const tripMetrics = [
    { field: 'began', agg: 'count', as: 'trips' },
    { field: 'distanceKm', agg: 'sum' },
    { field: 'durationMin', agg: 'sum' },
    { field: 'idleMin', agg: 'sum' },
  ];
  const previous = [
    { driverId: 'overnight-outgoing', trips: 1, distanceKm: 40, durationMin: 60, idleMin: 30 },
  ];
  expect(await report('trips', tripMetrics, '2026-05-04')).toEqual(previous);
  const current = [
    { driverId: 'overnight-incoming', trips: 1, distanceKm: 40, durationMin: 60, idleMin: 30 },
  ];
  expect(await report('trips', tripMetrics, '2026-05-05')).toEqual(current);
  expect(await report('trips', tripMetrics, '2026-05-05', ['overnight-outgoing'])).toEqual([]);
  expect(await report('trips', tripMetrics, '2026-05-05', ['overnight-incoming'])).toEqual(current);

  expect(
    await report(
      'stops',
      [
        { field: 'began', agg: 'count', as: 'stops' },
        { field: 'durationMin', agg: 'sum' },
      ],
      '2026-05-05',
    ),
  ).toEqual([{ driverId: 'overnight-incoming', stops: 1, durationMin: 60 }]);
  expect(
    await report(
      'zoneVisits',
      [
        { field: 'visits', agg: 'sum' },
        { field: 'dwellMin', agg: 'sum' },
      ],
      '2026-05-05',
    ),
  ).toEqual([{ driverId: 'overnight-incoming', visits: 1, dwellMin: 60 }]);

  const boundaries: readonly ['trips' | 'stops' | 'zoneVisits', string, string, string][] = [
    ['trips', 'began', 'ended', 'durationMin'],
    ['stops', 'began', 'ended', 'durationMin'],
    ['zoneVisits', 'entered', 'left', 'dwellMin'],
  ];
  for (const [source, started, finished, duration] of boundaries) {
    const grouped = async (field: string, from: string) =>
      (
        await run({
          spec: {
            source,
            groupBy: [{ field, granularity: 'hour' }, 'driverId'],
            metrics: [{ field: duration, agg: 'sum' }],
            ...(source === 'trips' ? { filter: [{ field: 'kind', op: '=', value: 'trip' }] } : {}),
          },
          from,
          to: from,
          unitIds: ['overnight-unit'],
        })
      ).rows;
    await expect(grouped(started, '2026-05-05')).resolves.toEqual([
      { [started]: '2026-05-05 00', driverId: 'overnight-incoming', [duration]: 60 },
    ]);
    await expect(grouped(started, '2026-05-04')).resolves.toEqual([
      { [started]: '2026-05-04 23', driverId: 'overnight-outgoing', [duration]: 60 },
    ]);
    await expect(grouped(finished, '2026-05-04')).resolves.toEqual([
      { [finished]: '2026-05-05 00', driverId: 'overnight-outgoing', [duration]: 60 },
    ]);
    expect(
      (
        await run({
          spec: {
            source,
            groupBy: [
              { field: started, granularity: 'hour' },
              { field: finished, granularity: 'hour' },
            ],
            metrics: [{ field: duration, agg: 'sum' }],
            driverIds: ['overnight-incoming'],
            ...(source === 'trips' ? { filter: [{ field: 'kind', op: '=', value: 'trip' }] } : {}),
          },
          from: '2026-05-05',
          to: '2026-05-05',
          unitIds: ['overnight-unit'],
        })
      ).rows,
    ).toEqual([
      {
        [started]: '2026-05-05 00',
        [finished]: '2026-05-05 01',
        [duration]: 60,
      },
    ]);
    /// Clipping is an internal grouping and attribution fact, never a rewrite of public stamps.
    expect(
      (
        await run({
          spec: {
            source,
            groupBy: ['driverId'],
            metrics: [
              { field: duration, agg: 'sum' },
              { field: started, agg: 'min' },
              { field: finished, agg: 'min' },
            ],
            ...(source === 'trips' ? { filter: [{ field: 'kind', op: '=', value: 'trip' }] } : {}),
          },
          from: '2026-05-05',
          to: '2026-05-05',
          unitIds: ['overnight-unit'],
        })
      ).rows,
    ).toEqual([
      {
        driverId: 'overnight-incoming',
        [started]: '2026-05-04 23:00',
        [finished]: '2026-05-05 01:00',
        [duration]: 60,
      },
    ]);
  }
});

it('reports whole handed-over occurrences for average and minimum through the public route', async () => {
  await addVehicle('whole-trip-unit', 'Whole trip unit');
  await db.insert(driver).values([
    { id: 'whole-trip-outgoing', name: 'Outgoing' },
    { id: 'whole-trip-incoming', name: 'Incoming' },
  ]);
  await db.insert(driverAssignment).values([
    {
      id: 'whole-trip-outgoing-assignment',
      vehicleId: 'whole-trip-unit',
      driverId: 'whole-trip-outgoing',
      source: 'app',
      beganAt: new Date('2026-06-01T10:00:00Z'),
      endedAt: new Date('2026-06-01T11:00:00Z'),
    },
    {
      id: 'whole-trip-incoming-assignment',
      vehicleId: 'whole-trip-unit',
      driverId: 'whole-trip-incoming',
      source: 'app',
      beganAt: new Date('2026-06-01T11:00:00Z'),
      endedAt: new Date('2026-06-01T12:00:00Z'),
    },
  ]);
  await addInterval(
    'whole-trip-unit',
    'trip',
    '2026-06-01T10:00:00Z',
    '2026-06-01T11:05:00Z',
    130,
    80,
  );

  const metrics = [
    { field: 'began', agg: 'count', as: 'trips' },
    { field: 'durationMin', agg: 'sum', as: 'drivingMin' },
    { field: 'durationMin', agg: 'avg', as: 'averageMin' },
    { field: 'durationMin', agg: 'min', as: 'shortestMin' },
    { field: 'distanceKm', agg: 'sum', as: 'distanceKm' },
    { field: 'distanceKm', agg: 'avg', as: 'averageKm' },
    { field: 'distanceKm', agg: 'min', as: 'shortestKm' },
    { field: 'maxSpeedKmh', agg: 'avg', as: 'averageSpeed' },
  ];
  const both = ['whole-trip-outgoing', 'whole-trip-incoming'];
  const ask = (groupBy: unknown[], driverIds?: string[], asked = metrics) =>
    run({
      spec: { source: 'trips', groupBy, metrics: asked, ...(driverIds ? { driverIds } : {}) },
      from: '2026-06-01',
      to: '2026-06-01',
      unitIds: ['whole-trip-unit'],
    });
  const whole = {
    unit: 'Whole trip unit',
    trips: 1,
    drivingMin: 65,
    averageMin: 65,
    shortestMin: 65,
    distanceKm: 130,
    averageKm: 130,
    shortestKm: 130,
    averageSpeed: 80,
  };
  const attributed = await ask(['unit'], both);
  expect(attributed.rows).toEqual([whole]);
  expect((await ask(['unit'])).rows).toEqual([whole]);
  expect((await ask(['unit'], ['whole-trip-incoming'])).rows).toEqual([
    { ...whole, drivingMin: 5, distanceKm: 10 },
  ]);
  expect((await ask(['driverId'], both, metrics.slice(0, 2))).rows).toEqual([
    { driverId: 'whole-trip-outgoing', trips: 1, drivingMin: 60 },
    { driverId: 'whole-trip-incoming', trips: 1, drivingMin: 5 },
  ]);

  const hourly = [
    { field: 'durationMin', agg: 'sum', as: 'drivingMin' },
    { field: 'durationMin', agg: 'avg', as: 'averageMin' },
    { field: 'durationMin', agg: 'min', as: 'shortestMin' },
  ];
  expect((await ask([{ field: 'began', granularity: 'hour' }], both, hourly)).rows).toEqual([
    { began: '2026-06-01 10', drivingMin: 60, averageMin: 65, shortestMin: 65 },
    { began: '2026-06-01 11', drivingMin: 5, averageMin: 65, shortestMin: 65 },
  ]);
});

it('reads rows kept before templates as the templates they ask, and leaves the rows as they were', async () => {
  const canned = {
    template: 'utilization',
    from: '2026-01-01',
    to: '2026-01-07',
    unitIds: ['v-old'],
    groupIds: ['g-old'],
    groupBy: 'day',
    columns: ['unit', 'trips'],
  };
  const windowed = {
    source: 'events',
    window: { from: '2026-01-01', to: '2026-01-07' },
    groupBy: ['type'],
    metrics: [{ field: 'events', agg: 'sum', as: 'n' }],
    columns: ['type', 'n'],
    totals: { on: 'type', label: 'All', of: ['n'] },
  };
  await db.insert(savedReport).values([
    { id: 'old-canned', name: 'Old canned', query: canned },
    { id: 'old-spec', name: 'Old spec', query: windowed },
    { id: 'old-junk', name: 'Asks nothing', query: { nothing: true } },
  ]);

  const list = (await (await app.request('/reports/saved')).json()) as {
    reports: { id: string; spec: Record<string, unknown> }[];
  };
  const byId = new Map(list.reports.map((one) => [one.id, one.spec]));
  /// The canned question is its spec; its dates and units are gone, its day grouping is not.
  expect(byId.get('old-canned')).toMatchObject({
    source: 'trips',
    groupBy: [{ field: 'unitId' }, { field: 'day' }],
    columns: ['day', 'unit', 'trips'],
    dense: true,
    totals: true,
  });
  expect(byId.get('old-canned')).not.toHaveProperty('filter');
  /// The spec loses its window, its short grouping names become fields, its totals line a switch.
  expect(byId.get('old-spec')).toEqual({
    source: 'events',
    groupBy: [{ field: 'type' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'n' }],
    columns: ['type', 'n'],
    totals: true,
  });
  /// A row that asks nothing is not listed, and not deleted either.
  expect(byId.has('old-junk')).toBe(false);
  const stored = await db.select().from(savedReport);
  expect(stored.find((row) => row.id === 'old-canned')?.query).toEqual(canned);
  expect(stored.find((row) => row.id === 'old-junk')).toBeDefined();

  /// And each runs by its id over the window and units of the run, not the ones it was kept with.
  const ran = await run({ reportId: 'old-spec', from: '2026-02-01', to: '2026-02-01' });
  expect(ran.columns.map((c) => c.key)).toEqual(['type', 'n']);
});

it('leaves out a stored row whose query no longer parses, and refuses one on save', async () => {
  await db.insert(savedReport).values({
    id: 'old-bad-tree',
    name: 'Broken tree',
    query: { source: 'events', filter: [{ all: 'not a list' }] },
  });

  /// The row is still there; it is the listing that cannot serve it as a template.
  const list = (await (await app.request('/reports/saved')).json()) as {
    reports: { id: string }[];
  };
  expect(list.reports.map((one) => one.id)).not.toContain('old-bad-tree');
  expect((await db.select().from(savedReport)).some((row) => row.id === 'old-bad-tree')).toBe(true);

  const bad = await post('/reports/saved', {
    name: 'Broken tree',
    spec: { source: 'events', filter: [{ all: 'not a list' }] },
  });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({ error: expect.any(String) });

  const nested = {
    source: 'events',
    filter: [
      {
        all: [
          {
            any: [
              { field: 'type', op: '=', value: 'harsh_brake' },
              { field: 'type', op: '=', value: 'overspeed' },
            ],
          },
        ],
      },
    ],
  };
  const made = await post('/reports/saved', { name: 'Nested', spec: nested });
  expect(made.status).toBe(201);
  expect(((await made.json()) as { spec: unknown }).spec).toEqual(nested);
});

it('runs a template by id over a scope of units and groups, and stamps only that template', async () => {
  await addVehicle('v-g1', 'Group One');
  await addVehicle('v-g2', 'Group Two');
  await addVehicle('v-out', 'Outside');
  await db.insert(unitGroup).values({ id: 'g-run', name: 'Run group' });
  await db.insert(unitGroupMember).values([
    { groupId: 'g-run', unitId: 'v-g1' },
    { groupId: 'g-run', unitId: 'v-g2' },
  ]);
  const day = { from: '2026-10-01', to: '2026-10-01' };

  const grouped = await run({ reportId: 'utilization', ...day, groupIds: ['g-run'] });
  expect(grouped.rows.map((row) => row.unit).sort()).toEqual(['Group One', 'Group Two']);
  const joined = await run({
    reportId: 'utilization',
    ...day,
    unitIds: ['v-out'],
    groupIds: ['g-run'],
  });
  expect(joined.rows).toHaveLength(3);
  const one = await run({ reportId: 'utilization', ...day, unitIds: ['v-out'] });
  expect(one.rows.map((row) => row.unit)).toEqual(['Outside']);
  expect(one.totals).toMatchObject({ unit: 'Total', trips: 0 });

  const list = (await (await app.request('/reports/saved')).json()) as {
    reports: { id: string; lastRunAt: string | null }[];
  };
  expect(list.reports.find((row) => row.id === 'utilization')?.lastRunAt).not.toBeNull();
  expect(list.reports.find((row) => row.id === 'camera_health')?.lastRunAt).toBeNull();

  /// A template not kept runs the same way and stamps nothing.
  const draft = await run({ spec: kept, ...day, unitIds: ['v-out'] });
  expect(draft.rows.map((row) => row.unit)).toEqual(['Outside']);
});

it('deletes one saved report, leaves its sibling, and guards the delete', async () => {
  const first = (await (
    await post('/reports/saved', { name: 'Delete me', spec: kept })
  ).json()) as {
    id: string;
  };
  const second = (await (await post('/reports/saved', { name: 'Keep me', spec: kept })).json()) as {
    id: string;
  };

  const res = await app.request(`/reports/saved/${first.id}`, { method: 'DELETE' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });

  const list = (await (await app.request('/reports/saved')).json()) as {
    reports: { id: string }[];
  };
  const ids = list.reports.map((row) => row.id);
  expect(ids).not.toContain(first.id);
  expect(ids).toContain(second.id);

  const missing = await app.request('/reports/saved/nope', { method: 'DELETE' });
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: 'no such report' });

  expect((await asViewer.request(`/reports/saved/${second.id}`, { method: 'DELETE' })).status).toBe(
    403,
  );
});

it('rejects each bad run with its message, but lets a viewer run', async () => {
  const bad = async (body: unknown, error: string) => {
    const res = await post('/reports/run', body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
  };
  const day = { from: '2026-01-05', to: '2026-01-05' };

  await bad({ ...day }, 'a reportId, or a spec with a source');
  await bad({ ...day, reportId: 'nope' }, 'no such report: nope');
  await bad({ ...base, template: 'nope' }, 'a reportId, or a spec with a source');
  await bad({ reportId: 'trips', from: '24-01-01', to: day.to }, 'from and to must be YYYY-MM-DD');
  await bad(
    { reportId: 'trips', from: '2026-02-30', to: day.to },
    'from and to must be YYYY-MM-DD',
  );
  await bad({ reportId: 'trips', from: '2026-02-02', to: '2026-02-01' }, 'to is before from');
  await bad({ spec: { source: 'trips', columns: ['mileage'] }, ...day }, 'no such column: mileage');

  const allowed = await asViewer.request('/reports/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId: 'trips', ...day }),
  });
  expect(allowed.status).toBe(200);
});

it('trips: two rows in the window with exact values and their totals', async () => {
  await addVehicle('v-trip', 'Trip Van');
  await addInterval(
    'v-trip',
    'trip',
    '2026-03-01T08:00:00.000Z',
    '2026-03-01T09:00:00.000Z',
    12.4,
    88.5,
  );
  await addInterval(
    'v-trip',
    'trip',
    '2026-03-01T10:00:00.000Z',
    '2026-03-01T10:30:00.000Z',
    5,
    60,
  );
  await addInterval(
    'v-trip',
    'trip',
    '2026-03-02T08:00:00.000Z',
    '2026-03-02T09:00:00.000Z',
    99,
    120,
  );
  await addInterval(
    'v-trip',
    'trip',
    '2026-03-02T00:00:00.000Z',
    '2026-03-02T01:00:00.000Z',
    98,
    110,
  );
  await addInterval('v-trip', 'idle', '2026-03-01T08:10:00.000Z', '2026-03-01T08:20:00.000Z');
  await addInterval('v-trip', 'idle', '2026-03-01T10:10:00.000Z', '2026-03-01T10:15:00.000Z');
  await addEvent('v-trip', 'cam-v-trip', '2026-03-01T08:30:00.000Z');
  await addEvent('v-trip', 'cam-v-trip', '2026-03-01T10:20:00.000Z');

  const result = await run({
    ...base,
    from: '2026-03-01',
    to: '2026-03-01',
    unitIds: ['v-trip'],
  });
  expect(result.rows).toHaveLength(2);
  expect(result.rows.some((row) => row.began === '2026-03-02 00:00')).toBe(false);

  const first = result.rows.find((row) => row.began === '2026-03-01 08:00')!;
  expect(first.unit).toBe('Trip Van');
  expect(first.ended).toBe('2026-03-01 09:00');
  expect(first.distanceKm).toBe(12.4);
  expect(first.durationMin).toBe(60);
  expect(first.idleMin).toBe(10);
  expect(first.maxSpeedKmh).toBe(89);
  expect(first.events).toBe(1);

  const second = result.rows.find((row) => row.began === '2026-03-01 10:00')!;
  expect(second.distanceKm).toBe(5);
  expect(second.durationMin).toBe(30);
  expect(second.idleMin).toBe(5);
  expect(second.maxSpeedKmh).toBe(60);
  expect(second.events).toBe(1);

  expect(result.totals).toEqual({
    unit: 'Total',
    distanceKm: 17.4,
    durationMin: 90,
    idleMin: 15,
    events: 2,
  });
});

it('utilization: includes the unit that sat, with zeros and no first move', async () => {
  await addVehicle('v-used', 'Used Van');
  await addVehicle('v-sat', 'Sat Van');
  await addInterval(
    'v-used',
    'trip',
    '2026-04-01T08:00:00.000Z',
    '2026-04-01T09:00:00.000Z',
    10,
    70,
  );
  await addInterval(
    'v-used',
    'trip',
    '2026-04-01T10:00:00.000Z',
    '2026-04-01T10:30:00.000Z',
    2,
    60,
  );
  await addInterval(
    'v-used',
    'trip',
    '2026-04-02T08:00:00.000Z',
    '2026-04-02T08:30:00.000Z',
    5,
    60,
  );
  await addInterval('v-used', 'idle', '2026-04-01T08:10:00.000Z', '2026-04-01T08:20:00.000Z');

  const result = await run({
    ...base,
    template: 'utilization',
    from: '2026-04-01',
    to: '2026-04-02',
    unitIds: ['v-used', 'v-sat'],
  });
  expect(result.rows).toHaveLength(2);

  const used = result.rows.find((row) => row.unit === 'Used Van')!;
  expect(used.days).toBe(2);
  expect(used.trips).toBe(3);
  expect(used.distanceKm).toBe(17);
  expect(used.drivingMin).toBe(120);
  expect(used.idleMin).toBe(10);
  expect(used.idleShare).toBe('8%');
  expect(used.firstMove).toBe('2026-04-01 08:00');
  expect(used.lastMove).toBe('2026-04-02 08:30');

  const sat = result.rows.find((row) => row.unit === 'Sat Van')!;
  expect(sat.days).toBe(0);
  expect(sat.trips).toBe(0);
  expect(sat.distanceKm).toBe(0);
  expect(sat.drivingMin).toBe(0);
  expect(sat.idleMin).toBe(0);
  expect(sat.idleShare).toBe('0%');
  expect('firstMove' in sat).toBe(false);
});

it('camera health: clips, bytes, card state and the quiet hours', async () => {
  await addVehicle('v-cam', 'Camera Van', {
    cameraSd: 'failing',
    cameraObstructed: true,
    lastSeenAt: new Date('2026-05-01T09:30:00.000Z'),
  });
  await addFix('cam-v-cam', '2026-05-01T08:15:00.000Z');
  await addFix('cam-v-cam', '2026-05-01T08:45:00.000Z');
  await addFix('cam-v-cam', '2026-05-01T09:10:00.000Z');
  await addFix('cam-v-cam', '2026-05-02T09:10:00.000Z');
  await addMedia('v-cam', 'cam-v-cam', '2026-05-01T07:00:00.000Z', 1000);
  await addMedia('v-cam', 'cam-v-cam', '2026-05-01T11:00:00.000Z', 2000);
  await addMedia('v-cam', 'cam-v-cam', '2026-05-02T07:00:00.000Z', 500);
  await addEvent('v-cam', 'cam-v-cam', '2026-05-01T12:00:00.000Z');

  const result = await run({
    ...base,
    template: 'camera_health',
    from: '2026-05-01',
    to: '2026-05-01',
    unitIds: ['v-cam'],
  });
  expect(result.rows).toHaveLength(1);
  const row = result.rows[0]!;
  expect(row.onlineShare).toBe('8%');
  expect(row.quietHours).toBe(22);
  expect(row.clips).toBe(2);
  expect(row.events).toBe(1);
  expect(row.sd).toBe('failing');
  expect(row.obstructed).toBe('yes');
  expect(row.dataBytes).toBe(3000);
  expect(row.lastSeen).toBe('2026-05-01 09:30');
});

it('asks camera health of units with a camera only, however the question groups them', async () => {
  const bare = {
    cameraChannels: null,
    cameraSd: 'failing',
    lastSeenAt: new Date('2026-05-11T09:30:00.000Z'),
  } as const;
  await addVehicle('v-filmed', 'Same Name', {});
  await addVehicle('v-bare', 'Same Name', bare);
  await addFix('cam-v-filmed', '2026-05-11T08:15:00.000Z');
  await addFix('cam-v-bare', '2026-05-11T08:15:00.000Z');
  await addMedia('v-bare', 'cam-v-bare', '2026-05-11T07:00:00.000Z', 1000);
  await addEvent('v-bare', 'cam-v-bare', '2026-05-11T12:00:00.000Z');
  const window = { from: '2026-05-11', to: '2026-05-11' };
  const unitIds = ['v-filmed', 'v-bare'];
  const report = await run({ ...base, template: 'camera_health', ...window, unitIds });
  expect(report.rows).toHaveLength(1);

  const filter = [{ field: 'unitId', op: 'in' as const, value: unitIds }];
  const ask = (source: string, more: object) => {
    const parsed = parseSpec({ source, window, filter, ...more });
    if ('error' in parsed) throw new Error(parsed.error);
    return runSpec(parsed.spec, 'UTC');
  };
  const total = await ask('health', {
    metrics: [
      { field: 'unitId', agg: 'countDistinct', as: 'cameras' },
      { field: 'onlineHours', agg: 'sum', as: 'hours' },
      { field: 'clips', agg: 'sum', as: 'clips' },
      { field: 'events', agg: 'sum', as: 'events' },
    ],
  });
  expect(total.rows).toEqual([{ cameras: 1, hours: 1, clips: 0, events: 0 }]);
  const dense = await ask('health', {
    groupBy: [{ field: 'unit' }, { field: 'day', granularity: 'day' }],
    metrics: [{ field: 'onlineHours', agg: 'sum', as: 'hours' }],
    dense: true,
  });
  expect(dense.rows).toHaveLength(1);
  /// Every other source still has the unit, its kept clips among them.
  const count = { metrics: [{ field: 'unitId', agg: 'countDistinct', as: 'units' }] };
  expect((await ask('units', count)).rows).toEqual([{ units: 2 }]);
  expect((await ask('media', count)).rows).toEqual([{ units: 1 }]);
});

it('utilization by day: a day column and one row per unit per day', async () => {
  await addVehicle('v-day-a', 'Day A');
  await addVehicle('v-day-b', 'Day B');
  await addInterval(
    'v-day-a',
    'trip',
    '2026-06-01T08:00:00.000Z',
    '2026-06-01T09:00:00.000Z',
    4,
    50,
  );
  await addInterval(
    'v-day-a',
    'trip',
    '2026-06-02T08:00:00.000Z',
    '2026-06-02T09:00:00.000Z',
    4,
    50,
  );
  await addInterval(
    'v-day-b',
    'trip',
    '2026-06-01T10:00:00.000Z',
    '2026-06-01T11:00:00.000Z',
    4,
    50,
  );

  const result = await run({
    ...base,
    template: 'utilization',
    from: '2026-06-01',
    to: '2026-06-02',
    unitIds: ['v-day-a', 'v-day-b'],
    groupBy: 'day',
  });
  expect(result.columns[0]!.key).toBe('day');
  expect(result.rows).toHaveLength(4);
  expect(result.rows.filter((row) => row.day === '2026-06-01')).toHaveLength(2);
  expect(result.rows.filter((row) => row.day === '2026-06-02')).toHaveLength(2);

  const sat = result.rows.find((row) => row.unit === 'Day B' && row.day === '2026-06-02')!;
  expect(sat.trips).toBe(0);
  expect(sat.idleShare).toBe('0%');
  expect('firstMove' in sat).toBe(false);
});

it('columns: keeps known keys in catalog order and falls back to the whole catalog', async () => {
  const picked = await run({
    ...base,
    from: '2026-08-01',
    to: '2026-08-01',
    columns: ['unit', 'invented'],
  });
  expect(picked.columns.map((column) => column.key)).toEqual(['unit']);

  const whole = await run({ ...base, from: '2026-08-01', to: '2026-08-01', columns: [] });
  expect(whole.columns).toHaveLength(8);
  expect(whole.columns[0]!.key).toBe('unit');
  expect(whole.columns.some((column) => column.key === 'distanceKm')).toBe(true);
});

it('answers totals null when no row matches', async () => {
  const result = await run({ ...base, from: '2030-01-01', to: '2030-01-01' });
  expect(result.rows).toEqual([]);
  expect(result.totals).toBeNull();
});

it('answers csv with its own content type, and refuses a format it cannot write', async () => {
  await addVehicle('v-fmt', 'Van Fmt');
  await addInterval('v-fmt', 'trip', '2026-09-01T08:00:00Z', '2026-09-01T09:00:00Z', 12.4, 80);
  const query = {
    template: 'utilization',
    from: '2026-09-01',
    to: '2026-09-01',
    unitIds: ['v-fmt'],
    groupBy: 'unit',
    columns: ['unit', 'trips', 'distanceKm'],
  };

  const csv = await post('/reports/run?format=csv', query);
  expect(csv.status).toBe(200);
  expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  expect(csv.headers.get('content-disposition')).toBe('attachment; filename="report.csv"');
  const lines = (await csv.text()).split('\r\n');
  expect(lines[0]).toBe('Unit,Trips,Distance (km)');
  expect(lines[1]).toBe('Van Fmt,1,12.4');

  const md = await post('/reports/run?format=md', query);
  expect(md.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
  expect(md.headers.get('content-disposition')).toBe('attachment; filename="report.md"');
  expect((await md.text()).split('\n')[0]).toBe('| Unit | Trips | Distance (km) |');

  const bad = await post('/reports/run?format=xml', query);
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: 'format: json, csv, md' });
});

it("exports csv and markdown in the signed-in person's units while json stays metric", async () => {
  await addVehicle('v-miles', 'Miles Van');
  await addInterval('v-miles', 'trip', '2026-09-02T08:00:00Z', '2026-09-02T09:00:00Z', 12.4, 80);
  const query = {
    template: 'utilization',
    from: '2026-09-02',
    to: '2026-09-02',
    unitIds: ['v-miles'],
    groupBy: 'unit',
    columns: ['unit', 'trips', 'distanceKm'],
  };
  const miles = appFor({
    ...owner,
    id: 'u-miles',
    email: 'miles@example.com',
    measurement: { speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' },
  });
  const csv = await post('/reports/run?format=csv', query, miles);
  const lines = (await csv.text()).split('\r\n');
  expect(lines[0]).toBe('Unit,Trips,Distance (mi)');
  expect(Number(lines[1]?.split(',')[2])).toBeCloseTo(7.71, 10);

  const json = await run(query, miles);
  expect(json.columns.map((column) => column.label)).toEqual(['Unit', 'Trips', 'Distance']);
  expect(json.rows[0]?.distanceKm).toBe(12.4);
});

it('refuses a spec that names no source, in the words an agent can act on', async () => {
  const res = await post('/reports/saved', { name: 'Nope', spec: { source: 'fuel' } });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: 'a source: trips, events, media, units, health, zoneVisits, stops',
  });
});
