import { and, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { calcState, dataUsage, event, interval, telemetry, vehicle } = await import(
  '../db/schema.js'
);
const { searchEvents } = await import('../domain/events/index.js');
const { listUnits } = await import('../domain/fleet/units.js');
const { vehicles } = await import('./vehicles.js');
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

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/', vehicles);

type Answered = {
  id: string;
  status: 'moving' | 'idle' | 'stopped' | 'offline';
  stateMs: number;
  address: string | null;
  distanceTodayKm: number;
  engineHours: number;
  dataMonthBytes: number;
  dataTotalBytes: number;
  openEvents: number;
};

async function units(): Promise<Answered[]> {
  const res = await app.request('/');
  const body = (await res.json()) as { vehicles: Answered[] };
  return body.vehicles;
}

function find(list: Answered[], id: string): Answered {
  const found = list.find((unit) => unit.id === id);
  if (!found) throw new Error(`no unit ${id} in the answer`);
  return found;
}

const MINUTE = 60 * 1000;

async function addVehicle(id: string, patch: Partial<typeof vehicle.$inferInsert> = {}) {
  await db.insert(vehicle).values({ id, ident: `${id}-ident`, name: id, ...patch });
}

async function addTelemetry(ident: string, at: number, acc: boolean, speedKmh: number) {
  await db.insert(telemetry).values({ ident, at: new Date(at), acc, speedKmh });
}

async function addTrip(
  id: string,
  vehicleId: string,
  begin: number,
  distance: number,
  ms = MINUTE,
) {
  await db.insert(interval).values({
    id,
    vehicleId,
    type: 'trip',
    begin: new Date(begin),
    end: new Date(begin + ms),
    metrics: { distance },
  });
}

async function addEvent(
  id: string,
  vehicleId: string,
  reviewStatus: 'new' | 'in_review' | 'action_needed' | 'done',
  onBoard = true,
) {
  await db.insert(event).values({
    id,
    key: id,
    ident: `${vehicleId}-ident`,
    vehicleId,
    type: 'harsh_brake',
    occurredAt: new Date(),
    receivedAt: new Date(),
    reviewStatus,
    onBoard,
  });
}

it('reports moving, idle, stopped and offline from the vehicle row', async () => {
  const now = Date.now();
  await addVehicle('moving', { acc: true, speedKmh: 40, lastSeenAt: new Date(now) });
  await addVehicle('idle', { acc: true, speedKmh: 0, lastSeenAt: new Date(now) });
  await addTelemetry('idle-ident', now - MINUTE, true, 30);
  await addVehicle('stopped', { acc: false, speedKmh: 0, lastSeenAt: new Date(now) });
  await addVehicle('offline', {
    acc: true,
    speedKmh: 40,
    lastSeenAt: new Date(now - 30 * MINUTE),
  });

  const list = await units();
  expect(find(list, 'moving').status).toBe('moving');
  expect(find(list, 'idle').status).toBe('idle');
  expect(find(list, 'stopped').status).toBe('stopped');
  expect(find(list, 'offline').status).toBe('offline');
});

it('keeps a quiet unit whose camera line is open parked, not offline', async () => {
  const old = new Date(Date.now() - 30 * MINUTE);
  await addVehicle('parked-line', { acc: false, speedKmh: 0, lastSeenAt: old, connected: true });
  await addVehicle('no-line', { acc: false, speedKmh: 0, lastSeenAt: old, connected: false });

  const list = await units();
  expect(find(list, 'parked-line').status).toBe('stopped');
  expect(find(list, 'no-line').status).toBe('offline');
});

it('keeps a unit at the moving floor idle, because the floor is exclusive', async () => {
  await addVehicle('creep', { acc: true, speedKmh: 2, lastSeenAt: new Date() });
  await addVehicle('floor', { acc: true, speedKmh: 3, lastSeenAt: new Date() });
  await addTelemetry('creep-ident', Date.now() - MINUTE, true, 30);
  await addTelemetry('floor-ident', Date.now() - MINUTE, true, 30);

  const list = await units();
  expect(find(list, 'creep').status).toBe('idle');
  expect(find(list, 'floor').status).toBe('idle');
});

it('measures state time from the last moving telemetry row', async () => {
  const now = Date.now();
  await addVehicle('mover', { acc: true, speedKmh: 40, lastSeenAt: new Date(now) });
  await addVehicle('parked', { acc: false, speedKmh: 0, lastSeenAt: new Date(now) });
  await addTelemetry('parked-ident', now - 20 * MINUTE, true, 40);

  const list = await units();
  expect(find(list, 'mover').stateMs).toBe(0);
  const stateMs = find(list, 'parked').stateMs;
  expect(stateMs).toBeGreaterThan(19 * MINUTE);
  expect(stateMs).toBeLessThan(21 * MINUTE);
});

it('measures an offline unit from the last time it was seen', async () => {
  const lastSeen = Date.now() - 30 * MINUTE;
  await addVehicle('gone', { acc: true, speedKmh: 40, lastSeenAt: new Date(lastSeen) });

  const stateMs = find(await units(), 'gone').stateMs;
  expect(stateMs).toBeGreaterThanOrEqual(29 * MINUTE);
  expect(stateMs).toBeLessThan(31 * MINUTE);
});

it("adds up only today's trips", async () => {
  const now = new Date();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  await addVehicle('traveller');
  await addTrip('trip-first', 'traveller', todayStart + 3 * 60 * MINUTE, 12.3);
  await addTrip('trip-second', 'traveller', todayStart + 7 * 60 * MINUTE, 7.8);
  await addTrip('trip-yesterday', 'traveller', todayStart - 2 * MINUTE, 99);

  expect(find(await units(), 'traveller').distanceTodayKm).toBe(20.1);
});

it('counts the share of a trip across midnight that fell today', async () => {
  const now = new Date();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  await addVehicle('night');
  await addTrip('trip-night', 'night', todayStart - 30 * MINUTE, 40, 40 * MINUTE);

  expect(find(await units(), 'night').distanceTodayKm).toBe(10);
});

it('counts the trip still open in the distance today and in the engine hours', async () => {
  const now = Date.now();
  await addVehicle('open');
  await db.insert(calcState).values({
    deviceKey: 'open',
    name: 'interval:trip',
    state: {
      '': {
        openedAt: new Date(now - 30 * MINUTE).toISOString(),
        lastActiveAt: new Date(now).toISOString(),
        counters: { distanceMetres: 5000 },
      },
    },
  });
  /// A stop at a light inside the open trip is in its half hour already.
  await db.insert(interval).values({
    id: 'open-light',
    vehicleId: 'open',
    type: 'idle',
    begin: new Date(now - 20 * MINUTE),
    end: new Date(now - 14 * MINUTE),
    metrics: {},
  });

  const unit = find(await units(), 'open');
  expect(unit.distanceTodayKm).toBeGreaterThan(0);
  expect(unit.engineHours).toBe(0.5);
});

it('counts the tasks that are not done, and no event that is not a task', async () => {
  await addVehicle('watched');
  await addEvent('event-new', 'watched', 'new');
  await addEvent('event-working', 'watched', 'in_review');
  await addEvent('event-acting', 'watched', 'action_needed');
  await addEvent('event-done', 'watched', 'done');
  await addEvent('event-record', 'watched', 'new', false);
  await addVehicle('recorded');
  await addEvent('event-only-record', 'recorded', 'new', false);

  const list = await units();
  expect(find(list, 'watched').openEvents).toBe(3);
  expect(find(list, 'recorded').openEvents).toBe(0);

  /// The Tasks page's own totals for the unit, over the three states that are not done.
  const shown = await Promise.all(
    ['new', 'in_review', 'action_needed'].map((review) =>
      searchEvents({ unit: 'watched', review }, 'UTC'),
    ),
  );
  expect(find(list, 'watched').openEvents).toBe(shown.reduce((sum, page) => sum + page.total, 0));
});

it('answers for a unit with no telemetry, intervals, events or usage', async () => {
  await addVehicle('plain');
  const unit = find(await units(), 'plain');

  expect(unit.status).toBe('offline');
  expect(unit.stateMs).toBe(0);
  expect(unit.distanceTodayKm).toBe(0);
  expect(unit.openEvents).toBe(0);
  expect(unit.address).toBeNull();
  expect(unit.dataMonthBytes).toBe(0);
  expect(unit.dataTotalBytes).toBe(0);
});

it('sums this month and the all-time total from the usage days', async () => {
  await addVehicle('metered');
  const now = new Date();
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  await db.insert(dataUsage).values([
    { ident: 'metered-ident', day: thisMonth.toISOString().slice(0, 10), bytes: 1_000 },
    { ident: 'metered-ident', day: lastMonth.toISOString().slice(0, 10), bytes: 2_500 },
    /// A camera whose clock runs ahead dates a day into a month that has not come. It belongs
    /// to the all-time figure and not to this month's.
    { ident: 'metered-ident', day: nextMonth.toISOString().slice(0, 10), bytes: 400 },
  ]);

  const unit = find(await units(), 'metered');
  expect(unit.dataMonthBytes).toBe(1_000);
  expect(unit.dataTotalBytes).toBe(3_900);
});

/// `coalesce` is all that stands between a counter that never fired and a null in the sum, and a
/// null here would reach the console as a missing column rather than a zero.
it('reads a trip whose distance counter never fired as zero', async () => {
  const now = new Date();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  await addVehicle('quiet-trip');
  await db.insert(interval).values({
    id: 'trip-no-distance',
    vehicleId: 'quiet-trip',
    type: 'trip',
    begin: new Date(todayStart + 60 * MINUTE),
    end: new Date(todayStart + 61 * MINUTE),
    metrics: {},
  });

  const unit = find(await units(), 'quiet-trip');
  expect(unit.distanceTodayKm).toBe(0);
  expect(Number.isNaN(unit.distanceTodayKm)).toBe(false);
});

it('answers one unit by id, the same as its row in the list, and 404 for none', async () => {
  await addVehicle('single');
  const res = await app.request('/single');
  expect(res.status).toBe(200);
  const unit = (await res.json()) as Answered;
  expect(unit).toEqual(find(await units(), 'single'));
  expect((await app.request('/no-such-unit')).status).toBe(404);
});

it('lists thirty days of SIM usage, zero-filled, ending today', async () => {
  await addVehicle('usage');
  const today = new Date().toISOString().slice(0, 10);
  await db.insert(dataUsage).values({ ident: 'usage-ident', day: today, bytes: 777 });
  const body = (await (await app.request('/usage/data')).json()) as {
    usage: { day: string; bytes: number }[];
    monthBytes: number;
    totalBytes: number;
  };
  expect(body.usage).toHaveLength(30);
  expect(body.usage.at(-1)).toEqual({ day: today, bytes: 777 });
  expect(body.usage[0]?.bytes).toBe(0);
  expect(body.totalBytes).toBe(777);
  expect((await app.request('/no-such-unit/data')).status).toBe(404);
});

it('reads only the units asked for, each the same as its row in the list', async () => {
  await addVehicle('picked', { acc: true, speedKmh: 40, lastSeenAt: new Date() });
  await addVehicle('passed-over');
  await addTelemetry('picked-ident', Date.now() - 20 * MINUTE, true, 40);
  await addTrip('trip-picked', 'picked', Date.now(), 4.5);
  await addEvent('event-picked', 'picked', 'new');
  await db
    .insert(dataUsage)
    .values({ ident: 'picked-ident', day: new Date().toISOString().slice(0, 10), bytes: 1_000 });

  // A moving unit's time in state ticks on: both reads must see the same clock.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  try {
    const one = await listUnits('UTC', ['picked']);
    expect(one).toHaveLength(1);
    expect(one[0]?.id).toBe('picked');
    expect(one[0]).toEqual((await listUnits('UTC')).find((unit) => unit.id === 'picked'));
  } finally {
    vi.useRealTimers();
  }
});

it('saves named channels, refuses a bad list, and fills channels the list leaves out', async () => {
  await addVehicle('named', { cameraChannels: 3 });
  const patch = (body: unknown) =>
    app.request('/named', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const saved = (await (
    await patch({
      channels: [
        { name: ' Road ', on: true },
        { name: 'Cabin', on: false },
      ],
    })
  ).json()) as { channels: { name: string; on: boolean }[] };
  expect(saved.channels).toEqual([
    { name: 'Road', on: true },
    { name: 'Cabin', on: false },
    { name: 'Channel 3', on: true },
  ]);
  expect((await patch({ channels: [{ name: 'x', on: 'yes' }] })).status).toBe(400);
  expect((await patch({ channels: [] })).status).toBe(400);
});

it('counts engine hours from every trip and idle, and nothing else', async () => {
  await addVehicle('hours');
  const at = (h: number) => new Date(Date.UTC(2026, 0, 1) + h * 3_600_000);
  await db.insert(interval).values([
    { id: 'h-trip', vehicleId: 'hours', type: 'trip', begin: at(8), end: at(10), metrics: {} },
    { id: 'h-idle', vehicleId: 'hours', type: 'idle', begin: at(10), end: at(10.5), metrics: {} },
    /// An idle at a light inside the trip is already in the trip's two hours.
    { id: 'h-light', vehicleId: 'hours', type: 'idle', begin: at(9), end: at(9.2), metrics: {} },
    /// An idle that runs on past the trip's end adds only the part outside it.
    { id: 'h-kerb', vehicleId: 'hours', type: 'idle', begin: at(7.9), end: at(8.1), metrics: {} },
    { id: 'h-stop', vehicleId: 'hours', type: 'stop', begin: at(11), end: at(20), metrics: {} },
  ]);
  expect(find(await units(), 'hours').engineHours).toBe(2.6);
});

it('saves a VIN on the profile, trimmed and in capitals', async () => {
  await addVehicle('vin');
  const res = await app.request('/vin', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ vin: ' wdb9066331s123456 ' }),
  });
  expect(((await res.json()) as { vin: string }).vin).toBe('WDB9066331S123456');
});

it('draws a unit as a van until somebody picks another vehicle, and audits the pick', async () => {
  const { audit } = await import('../db/schema.js');
  await addVehicle('icon');
  expect(((await (await app.request('/icon')).json()) as { icon: string }).icon).toBe('van');
  const pick = (icon: unknown) =>
    app.request('/icon', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ icon }),
    });
  const res = await pick('pickup');
  expect(res.status).toBe(200);
  expect(((await res.json()) as { icon: string }).icon).toBe('pickup');
  expect((await db.select().from(audit)).at(-1)).toMatchObject({
    action: 'settings.write',
    target: 'icon',
    actorId: 'u1',
    detail: { unit: 'changed', fields: ['icon'] },
  });
  expect((await pick('boat')).status).toBe(400);
  expect(find(await units(), 'icon')).toMatchObject({ icon: 'pickup' });
});

it('paints a unit blue until somebody picks another colour', async () => {
  await addVehicle('paint');
  expect(find(await units(), 'paint')).toMatchObject({ color: 'blue' });
  const paint = (color: unknown) =>
    app.request('/paint', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ color }),
    });
  expect(((await (await paint('navy')).json()) as { color: string }).color).toBe('navy');
  expect((await paint('#123456')).status).toBe(400);
  expect(find(await units(), 'paint')).toMatchObject({ color: 'navy' });
});

it('calls a stop a stop while the trip holds it and parked once the trip has ended, engine or not', async () => {
  const now = Date.now();
  // Engine off at a drop-off a minute after driving: still the trip, so a stop.
  await addVehicle('dropoff', { acc: false, speedKmh: 0, lastSeenAt: new Date(now) });
  await addTelemetry('dropoff-ident', now - MINUTE, true, 30);
  // Engine running at a kerb ten minutes after driving: the trip has ended, so parked.
  await addVehicle('kerb', { acc: true, speedKmh: 0, lastSeenAt: new Date(now) });
  await addTelemetry('kerb-ident', now - 10 * MINUTE, true, 30);
  // Never driven: parked.
  await addVehicle('never', { acc: true, speedKmh: 0, lastSeenAt: new Date(now) });

  const list = await units();
  expect(find(list, 'dropoff').status).toBe('idle');
  expect(find(list, 'kerb').status).toBe('stopped');
  expect(find(list, 'never').status).toBe('stopped');
});

describe("a unit's trip settings", () => {
  const trip = (id: string, body: unknown) =>
    app.request(`/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ trip: body }),
    });
  type TripAnswer = {
    trip: { settings: Record<string, unknown>; own: string[]; ignitionSensor: boolean };
  };
  const answered = async (id: string) =>
    ((await (await app.request(`/${id}`)).json()) as TripAnswer).trip;
  const replay = async (id: string) =>
    (
      await db
        .select()
        .from(calcState)
        .where(and(eq(calcState.deviceKey, id), eq(calcState.name, 'replay')))
    )[0]?.state as { from: string } | undefined;

  it('starts at the install defaults, its own Ignition sensor detecting', async () => {
    await addVehicle('trip-new', { protocol: 'jt808' });
    expect(await answered('trip-new')).toEqual({
      settings: {
        detection: 'ignition',
        movingKmh: 3,
        stillSeconds: 120,
        minMovingSeconds: 60,
        shortestSeconds: 120,
        leastKm: 0.3,
        idleShortestSeconds: 300,
        gapMinutes: 15,
      },
      own: [],
      ignitionSensor: true,
    });
  });

  it('refuses a setting out of its range or unknown, naming it, and changes nothing', async () => {
    await addVehicle('trip-bad');
    for (const [body, error] of [
      [{ movingKmh: 0 }, 'trip.movingKmh is a number from 1 to 50'],
      [{ gapMinutes: 1441 }, 'trip.gapMinutes is a whole number from 1 to 1440'],
      [{ stillSeconds: 90.5 }, 'trip.stillSeconds is a whole number from 0 to 86400'],
      [{ leastKm: '2' }, 'trip.leastKm is a number from 0 to 100'],
      [{ detection: 'gps' }, 'trip.detection is one of ignition, speed'],
      [{ wheels: 4 }, 'trip.wheels is not a trip setting'],
      [[3], 'trip is an object of trip settings'],
    ] as const) {
      const res = await trip('trip-bad', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
    expect((await answered('trip-bad')).own).toEqual([]);
    expect(await replay('trip-bad')).toBeUndefined();
  });

  it('keeps a setting as its own, audits it, recomputes, and goes back to the default on null', async () => {
    const { audit } = await import('../db/schema.js');
    await addVehicle('trip-own');
    expect((await trip('trip-own', { movingKmh: 8, stillSeconds: 300 })).status).toBe(200);
    expect(await answered('trip-own')).toMatchObject({
      settings: { movingKmh: 8, stillSeconds: 300, gapMinutes: 15 },
      own: ['movingKmh', 'stillSeconds'],
    });
    expect((await db.select().from(audit)).at(-1)).toMatchObject({
      action: 'settings.write',
      target: 'trip-own',
      detail: { unit: 'changed', fields: ['trip'], trip: { movingKmh: 8, stillSeconds: 300 } },
    });
    expect(await replay('trip-own')).toMatchObject({ from: new Date(0).toISOString() });

    expect((await trip('trip-own', { movingKmh: null })).status).toBe(200);
    expect(await answered('trip-own')).toMatchObject({
      settings: { movingKmh: 3, stillSeconds: 300 },
      own: ['stillSeconds'],
    });
  });

  it('answers 404 for a unit that is not there, and writes nothing', async () => {
    const res = await trip('trip-nobody', { movingKmh: 8 });
    expect(res.status).toBe(404);
    expect(await replay('trip-nobody')).toBeUndefined();
  });

  it('recomputes only when a setting it detects with changes', async () => {
    await addVehicle('trip-same', { trip: { leastKm: 1 } });
    expect((await trip('trip-same', { leastKm: 1, movingKmh: 3 })).status).toBe(200);
    expect(await replay('trip-same')).toBeUndefined();
    expect((await answered('trip-same')).own).toEqual(['leastKm', 'movingKmh']);
  });

  it('detects by speed without an Ignition sensor, and says so', async () => {
    const { sensor } = await import('../db/schema.js');
    await addVehicle('trip-bare');
    await db
      .delete(sensor)
      .where(and(eq(sensor.vehicleId, 'trip-bare'), eq(sensor.type, 'ignition')));
    expect(await answered('trip-bare')).toMatchObject({
      settings: { detection: 'speed' },
      ignitionSensor: false,
    });
  });

  it('reads its own moving speed and still time for its status', async () => {
    const now = Date.now();
    /// 40 km/h is moving at the default 3 and not at a floor of 50.
    await addVehicle('trip-slow', { acc: true, speedKmh: 40, lastSeenAt: new Date(now) });
    await addVehicle('trip-fast', {
      acc: true,
      speedKmh: 40,
      lastSeenAt: new Date(now),
      trip: { movingKmh: 50 },
    });
    expect(find(await units(), 'trip-slow').status).toBe('moving');
    expect(find(await units(), 'trip-fast').status).toBe('stopped');
    /// Five minutes after driving: past the default two of still, inside a unit's ten.
    await addVehicle('trip-wait', { acc: false, speedKmh: 0, lastSeenAt: new Date(now) });
    await addTelemetry('trip-wait-ident', now - 5 * MINUTE, true, 30);
    await addVehicle('trip-long', {
      acc: false,
      speedKmh: 0,
      lastSeenAt: new Date(now),
      trip: { stillSeconds: 600 },
    });
    await addTelemetry('trip-long-ident', now - 5 * MINUTE, true, 30);
    expect(find(await units(), 'trip-wait').status).toBe('stopped');
    expect(find(await units(), 'trip-long').status).toBe('idle');
  });

  it('answers the moving speed per unit in the history it reads, not the install one', async () => {
    const now = Date.now();
    await addVehicle('trip-crawl', {
      acc: false,
      speedKmh: 0,
      lastSeenAt: new Date(now),
      trip: { movingKmh: 50 },
    });
    /// At 30 km/h a minute ago: moving at the default floor, not at this unit's 50.
    await addTelemetry('trip-crawl-ident', now - MINUTE, true, 30);
    expect(find(await units(), 'trip-crawl').status).toBe('stopped');
  });
});
