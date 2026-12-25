import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { event, interval, telemetry, vehicle } = await import('../db/schema.js');
const { trips } = await import('./trips.js');
const { Hono } = await import('hono');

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
app.route('/', trips);

type TripBody = {
  trips: Array<{
    id: string;
    begin: string;
    end: string;
    distanceKm: number;
    maxSpeedKmh: number;
    avgSpeedKmh: number;
    idleMs: number;
    startAddress: string | null;
    endAddress: string | null;
  }>;
};
type TrackBody = {
  points: Array<{ at: string; position: { latitude: number; longitude: number; speed: number } }>;
};

const DAY = '2026-05-04';

await db.insert(vehicle).values([
  { id: 'veh-1', name: 'Van', ident: 'ident-1' },
  { id: 'veh-2', name: 'Truck', ident: 'ident-2' },
]);

await db.insert(interval).values([
  {
    id: 'trip-a',
    vehicleId: 'veh-1',
    type: 'trip',
    begin: new Date('2026-05-04T08:00:00.000Z'),
    end: new Date('2026-05-04T09:00:00.000Z'),
    metrics: { distance: 12.5, maxSpeed: 80 },
  },
  {
    id: 'trip-b',
    vehicleId: 'veh-1',
    type: 'trip',
    begin: new Date('2026-05-04T10:00:00.000Z'),
    end: new Date('2026-05-04T11:00:00.000Z'),
    metrics: { distance: 6.5, maxSpeed: 60 },
  },
  {
    id: 'trip-empty',
    vehicleId: 'veh-1',
    type: 'trip',
    begin: new Date('2026-05-04T12:00:00.000Z'),
    end: new Date('2026-05-04T12:30:00.000Z'),
    metrics: {},
  },
  {
    id: 'trip-prev',
    vehicleId: 'veh-1',
    type: 'trip',
    begin: new Date('2026-05-03T22:00:00.000Z'),
    end: new Date('2026-05-03T23:00:00.000Z'),
    metrics: { distance: 99, maxSpeed: 120 },
  },
  {
    id: 'idle-a1',
    vehicleId: 'veh-1',
    type: 'idle',
    begin: new Date('2026-05-04T08:10:00.000Z'),
    end: new Date('2026-05-04T08:20:00.000Z'),
    metrics: {},
  },
  {
    id: 'idle-a2',
    vehicleId: 'veh-1',
    type: 'idle',
    begin: new Date('2026-05-04T08:30:00.000Z'),
    end: new Date('2026-05-04T08:35:00.000Z'),
    metrics: {},
  },
  {
    id: 'idle-out',
    vehicleId: 'veh-1',
    type: 'idle',
    begin: new Date('2026-05-04T09:30:00.000Z'),
    end: new Date('2026-05-04T09:40:00.000Z'),
    metrics: {},
  },
]);

await db.insert(telemetry).values([
  {
    ident: 'ident-1',
    at: new Date('2026-05-04T08:00:00.000Z'),
    lat: 52.1,
    lon: 4.2,
    speedKmh: 30,
  },
  {
    ident: 'ident-1',
    at: new Date('2026-05-04T08:05:00.000Z'),
    lat: 52.2,
    lon: 4.3,
    speedKmh: 45,
  },
  {
    ident: 'ident-1',
    at: new Date('2026-05-04T08:10:00.000Z'),
    lat: 52.3,
    lon: 4.4,
    speedKmh: 50,
  },
  { ident: 'ident-2', at: new Date('2026-05-04T08:07:00.000Z'), lat: 51, lon: 3, speedKmh: 10 },
]);

it('lists the day trips in begin order with their counters', async () => {
  const res = await app.request(`/veh-1/trips?day=${DAY}`);
  expect(res.status).toBe(200);

  const body = (await res.json()) as TripBody;
  expect(body.trips.map((trip) => trip.id)).toEqual(['trip-a', 'trip-b', 'trip-empty']);

  const first = body.trips[0];
  expect(first?.distanceKm).toBe(12.5);
  expect(first?.maxSpeedKmh).toBe(80);
  /// 12.5 km over the hour from begin to end, whatever the speed samples averaged.
  expect(first?.avgSpeedKmh).toBe(12.5);
  expect(first?.begin).toBe('2026-05-04T08:00:00.000Z');
  expect(first?.end).toBe('2026-05-04T09:00:00.000Z');
  expect(first?.startAddress).toMatch(/^near Scheveningen, /);
  expect(first?.endAddress).toMatch(/^near /);

  /// The console's `Trip` type is the contract: a key the server invents is dead weight no screen
  /// reads, and a missing one renders as a blank column.
  expect(Object.keys(first ?? {}).sort()).toEqual([
    'avgSpeedKmh',
    'begin',
    'co2Kg',
    'distanceKm',
    'driver',
    'end',
    'endAddress',
    'id',
    'idleMs',
    'maxSpeedKmh',
    'note',
    'purpose',
    'startAddress',
  ]);
});

it('answers zeros for a trip whose metrics are empty', async () => {
  const res = await app.request(`/veh-1/trips?day=${DAY}`);
  const body = (await res.json()) as TripBody;

  const empty = body.trips.find((trip) => trip.id === 'trip-empty');
  expect(empty?.distanceKm).toBe(0);
  expect(empty?.maxSpeedKmh).toBe(0);
  expect(empty?.avgSpeedKmh).toBe(0);
});

it('sums only the idle intervals that begin inside the trip', async () => {
  const res = await app.request(`/veh-1/trips?day=${DAY}`);
  const body = (await res.json()) as TripBody;

  const tripA = body.trips.find((trip) => trip.id === 'trip-a');
  expect(tripA?.idleMs).toBe(15 * 60 * 1000);

  const tripB = body.trips.find((trip) => trip.id === 'trip-b');
  expect(tripB?.idleMs).toBe(0);
});

it('leaves out a trip that begins on the previous UTC day', async () => {
  const res = await app.request(`/veh-1/trips?day=${DAY}`);
  const body = (await res.json()) as TripBody;

  expect(body.trips.map((trip) => trip.id)).not.toContain('trip-prev');
});

it('answers 404 for an unknown vehicle, 400 for a malformed day, 200 for an empty day', async () => {
  const unknown = await app.request('/veh-missing/trips?day=2026-05-04');
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toEqual({ error: 'no such vehicle' });

  const malformed = await app.request('/veh-1/trips?day=04-05-2026');
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ error: 'day must be YYYY-MM-DD, or from and to' });

  const empty = await app.request('/veh-1/trips?day=2026-06-01');
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual({ trips: [] });
});

it('returns only the vehicle own points in ascending time, four keys each', async () => {
  const res = await app.request(
    '/veh-1/track?from=2026-05-04T08:00:00.000Z&to=2026-05-04T09:00:00.000Z',
  );
  expect(res.status).toBe(200);

  const body = (await res.json()) as TrackBody;
  expect(body.points.map((point) => point.at)).toEqual([
    '2026-05-04T08:00:00.000Z',
    '2026-05-04T08:05:00.000Z',
    '2026-05-04T08:10:00.000Z',
  ]);
  expect(body.points.map((point) => point.position.latitude)).toEqual([52.1, 52.2, 52.3]);

  for (const point of body.points) {
    expect(Object.keys(point).sort()).toEqual(['at', 'position']);
    expect(Object.keys(point.position).sort()).toEqual(['latitude', 'longitude', 'speed']);
  }
});

it('answers 400 when to is before from', async () => {
  const res = await app.request(
    '/veh-1/track?from=2026-05-04T09:00:00.000Z&to=2026-05-04T08:00:00.000Z',
  );
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'to is before from' });
});

it('lists the trips that begin inside a window of hours, and refuses a window it cannot read', async () => {
  const res = await app.request(
    '/veh-1/trips?from=2026-05-04T09:00:00.000Z&to=2026-05-04T11:59:59.999Z',
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as TripBody;
  expect(body.trips.map((trip) => trip.id)).toEqual(['trip-b']);

  expect((await app.request('/veh-1/trips?from=nope&to=2026-05-04T10:00:00.000Z')).status).toBe(
    400,
  );
  expect(
    (await app.request('/veh-1/trips?from=2026-05-04T10:00:00.000Z&to=2026-05-04T09:00:00.000Z'))
      .status,
  ).toBe(400);
  expect(
    (await app.request('/veh-1/trips?from=2026-01-01T00:00:00.000Z&to=2026-05-04T00:00:00.000Z'))
      .status,
  ).toBe(400);
});

it('counts each day of a stretch, and refuses a stretch it will not count', async () => {
  const res = await app.request('/veh-1/days?from=2026-05-03&to=2026-05-04');
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    days: { day: string; trips: number; messages: number; events: number; media: number }[];
  };
  expect(body.days.map((d) => d.day)).toEqual(['2026-05-03', '2026-05-04']);
  expect(body.days[1]?.trips).toBe(3);
  /// Only events on the board count, the ones the day itself lists.
  const card = (id: string, onBoard: boolean) => ({
    id,
    key: id,
    ident: 'ident-1',
    vehicleId: 'veh-1',
    type: 'harsh_brake',
    severity: 2,
    confidence: 0.8,
    occurredAt: new Date('2026-05-04T09:00:00.000Z'),
    receivedAt: new Date('2026-05-04T09:00:00.000Z'),
    onBoard,
  });
  await db.insert(event).values([card('ev-board', true), card('ev-kept', false)]);
  const counted = (await (
    await app.request('/veh-1/days?from=2026-05-04&to=2026-05-04')
  ).json()) as {
    days: { events: number }[];
  };
  expect(counted.days[0]?.events).toBe(1);
  expect((await app.request('/veh-1/days?from=2026-05-04&to=2026-05-03')).status).toBe(400);
  expect((await app.request('/veh-1/days?from=2026-01-01&to=2026-05-04')).status).toBe(400);
  expect((await app.request('/nobody/days?from=2026-05-03&to=2026-05-04')).status).toBe(404);
});

it('keeps a purpose and the latest note on a trip by when it began, and refuses a trip not there', async () => {
  const send = (path: string, body: unknown) =>
    app.request(`/veh-1/trips/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const begin = '2026-05-04T08:00:00.000Z';
  expect((await send('purpose', { begin, purpose: 'business' })).status).toBe(200);
  expect((await send('comments', { begin, body: 'client visit' })).status).toBe(201);
  expect((await send('comments', { begin, body: ' fuel stop ' })).status).toBe(201);
  const listed = (await (await app.request(`/veh-1/trips?day=${DAY}`)).json()) as {
    trips: { id: string; purpose: string | null; note: string | null; co2Kg: number }[];
  };
  const a = listed.trips.find((t) => t.id === 'trip-a');
  expect(a?.purpose).toBe('business');
  expect(a?.note).toBe('fuel stop');
  expect(a?.co2Kg).toBe(2.25);
  expect(listed.trips.find((t) => t.id !== 'trip-a')?.note).toBeNull();

  expect((await send('purpose', { begin, purpose: null })).status).toBe(200);
  expect((await send('purpose', { begin, purpose: 'leisure' })).status).toBe(400);
  expect((await send('purpose', { begin: 'soon' })).status).toBe(400);
  const later = { begin: '2026-05-04T08:01:00.000Z', purpose: 'private' };
  expect((await send('purpose', later)).status).toBe(404);
});
