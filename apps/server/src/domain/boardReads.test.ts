// What the board, the nearest-unit search, a unit's trip list and the fleet's sensor readings answer
// for one fixed fleet, and how many statements each takes however many units or trips it holds.
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, dataUsage, event, interval, place, telemetry, vehicle } = await import(
  '../db/schema.js'
);
const { env } = await import('../config/env.js');
const { limits } = await import('../config/limits.js');
const { listUnits } = await import('./fleet/units.js');
const { nearestUnits } = await import('./fleet/nearest.js');
const { trackBetween, tripsBetween } = await import('./ingest/trips.js');
/// These reads are about the trips, not who drove them.
const NOBODY = { withDrivers: false };
const { fleetReadings } = await import('./ingest/sensors.js');

const MIN = 60_000;
const NOW = Date.UTC(2026, 4, 6, 12, 0, 0);
const at = (hour: number, minute = 0, day = 6) => new Date(Date.UTC(2026, 4, day, hour, minute));
const ago = (minutes: number) => new Date(NOW - minutes * MIN);

let statements = 0;
const execute = PglitePreparedQuery.prototype.execute;
const asked = async <T>(run: () => Promise<T>): Promise<{ value: T; statements: number }> => {
  statements = 0;
  const value = await run();
  return { value, statements };
};

type Fix = {
  at: Date;
  lat?: number;
  lon?: number;
  speedKmh?: number;
  acc?: boolean;
  valid?: boolean;
  satellites?: number;
};
const fixes = (ident: string, rows: Fix[]) =>
  rows.map((row) => ({
    ident,
    lat: 59.3,
    lon: 18.0,
    speedKmh: 0,
    acc: false,
    valid: true,
    satellites: 8,
    ...row,
  }));
const every = (from: Date, to: Date, step: number, make: (at: Date, i: number) => Partial<Fix>) => {
  const out: Fix[] = [];
  for (let t = from.getTime(), i = 0; t <= to.getTime(); t += step * MIN, i += 1)
    out.push({ at: new Date(t), ...make(new Date(t), i) });
  return out;
};
const driving = (i: number): Partial<Fix> => ({
  acc: true,
  speedKmh: 50,
  lat: 59.3 + i / 1000,
  lon: 18.0 + i / 2000,
  satellites: 9,
});

const trip = (vehicleId: string, begin: Date, end: Date, distance: number) => ({
  id: `trip-${vehicleId}-${begin.getTime()}`,
  vehicleId,
  type: 'trip',
  begin,
  end,
  metrics: { distance, maxSpeed: 80 },
});
const idle = (vehicleId: string, begin: Date, end: Date, partitionKey = '') => ({
  id: `idle-${vehicleId}-${begin.getTime()}-${partitionKey}`,
  vehicleId,
  type: 'idle',
  begin,
  end,
  partitionKey,
  metrics: {},
});

const units = [
  { id: 'u-a', name: 'a-mover', ident: 'i-a', lat: 59.34, lon: 18.02, speedKmh: 50, acc: true },
  { id: 'u-b', name: 'b-idle', ident: 'i-b', lat: 59.31, lon: 18.0, speedKmh: 0, acc: true },
  { id: 'u-c', name: 'c-parked', ident: 'i-c', lat: 59.32, lon: 18.1, speedKmh: 0, acc: false },
  { id: 'u-d', name: 'd-ghost', ident: 'i-d', lat: 57.7, lon: 11.97, speedKmh: 0, acc: false },
  { id: 'u-e', name: 'e-camera', ident: 'i-e', connected: true },
  { id: 'u-f', name: 'f-blank', ident: 'i-f' },
  { id: 'u-g', name: 'g-overlap', ident: 'i-g', lat: 59.35, lon: 18.05, acc: false },
  { id: 'u-h', name: 'h-never', ident: 'i-h', lat: 59.36, lon: 18.06, acc: false },
  { id: 'u-i', name: 'i-always', ident: 'i-i', lat: 59.37, lon: 18.07, speedKmh: 60, acc: true },
];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  PglitePreparedQuery.prototype.execute = function (
    this: unknown,
    ...args: Parameters<typeof execute>
  ) {
    statements += 1;
    return execute.apply(this as never, args);
  } as typeof execute;

  await db.insert(vehicle).values(
    units.map((u) => ({
      ...u,
      lastSeenAt:
        u.id === 'u-d'
          ? ago(2 * 24 * 60)
          : u.id === 'u-e' || u.id === 'u-f'
            ? null
            : u.id === 'u-g'
              ? ago(60)
              : ago(0.1),
    })),
  );

  await db.insert(telemetry).values([
    /// Parked from 11:00 to 11:20, then on the road: still is the 11:19 fix, moved the last one.
    ...fixes('i-a', [
      ...every(at(7), at(8), 10, (_, i) => driving(i)),
      ...every(at(11), at(11, 19), 1, () => ({})),
      ...every(at(11, 20), at(11, 59), 1, (_, i) => driving(i + 10)),
      { at: new Date(NOW - 6_000), ...driving(50) },
    ]),
    /// Stood at the lights: moved a minute ago, and the newest message is a bad fix at speed.
    ...fixes('i-b', [
      ...every(at(11, 30), at(11, 58), 1, (_, i) => driving(i)),
      { at: at(11, 59), acc: true, speedKmh: 0 },
      { at: new Date(NOW - 30_000), acc: true, speedKmh: 0 },
      { at: new Date(NOW - 10_000), acc: true, speedKmh: 90, valid: false, satellites: 2 },
    ]),
    /// Drove until nine, parked since: moved is 09:00.
    ...fixes('i-c', [
      ...every(at(8), at(9), 10, (_, i) => driving(i)),
      ...every(at(9, 10), at(11, 50), 10, () => ({ lat: 59.32, lon: 18.1 })),
    ]),
    ...fixes('i-d', [{ at: ago(2 * 24 * 60 + 5), ...driving(1) }]),
    ...fixes('i-g', [...every(at(9, 30), at(11), 15, (_, i) => driving(i))]),
    /// Never moved, and its first message is a bad fix.
    ...fixes('i-h', [{ at: ago(300), valid: false }, ...every(ago(240), ago(1), 60, () => ({}))]),
    /// Never still.
    ...fixes(
      'i-i',
      every(ago(120), ago(0), 20, (_, i) => driving(i)),
    ),
  ]);

  await db.insert(interval).values([
    /// Today's trip with an idle inside it and one on its own.
    trip('u-a', at(7), at(8), 30),
    idle('u-a', at(7, 30), at(7, 40)),
    idle('u-a', at(9), at(9, 10)),
    /// Began yesterday, so only the part after midnight is today's.
    trip('u-a', at(23, 0, 5), at(1), 40),
    trip('u-a', at(3, 0, 4), at(3, 30, 4), 10),
    trip('u-c', at(8), at(9), 22.2),
    idle('u-c', at(8, 20), at(8, 25)),
    /// Trips and idles that overlap each other, which the engine does not write and the sum must
    /// still treat the way it always has.
    trip('u-g', at(10), at(11), 5),
    trip('u-g', at(10, 30), at(11, 30), 6),
    idle('u-g', at(10, 45), at(11, 15)),
    idle('u-g', at(10, 50), at(11, 5), 'b'),
    idle('u-g', at(11, 40), at(11, 45)),
  ]);
  await db.insert(calcState).values([
    {
      deviceKey: 'u-a',
      name: 'interval:trip',
      state: {
        '': {
          openedAt: at(11, 20).toISOString(),
          lastActiveAt: at(11, 59).toISOString(),
          counters: { distanceMetres: 20_000 },
        },
      },
    },
    {
      deviceKey: 'u-g',
      name: 'interval:trip',
      state: { '': { openedAt: at(10, 40).toISOString(), counters: { distanceMetres: 0 } } },
    },
  ]);
  const types = ['tamper', 'overspeed'];
  await db.insert(event).values(
    (['new', 'new', 'done', 'new'] as const).map((reviewStatus, i) => ({
      id: `ev-${i}`,
      key: `ev-${i}`,
      ident: i < 3 ? 'i-a' : 'i-c',
      vehicleId: i < 3 ? 'u-a' : 'u-c',
      type: types[i % 2] ?? 'tamper',
      occurredAt: ago(i),
      receivedAt: ago(i),
      reviewStatus,
    })),
  );
  await db.insert(dataUsage).values([
    { ident: 'i-a', day: '2026-05-05', bytes: 1_000 },
    { ident: 'i-a', day: '2026-05-06', bytes: 2_500 },
    { ident: 'i-a', day: '2026-04-30', bytes: 40_000 },
    { ident: 'i-c', day: '2026-03-30', bytes: 7 },
    { ident: 'i-c', day: '2026-06-02', bytes: 11 },
  ]);

  /// The geocoder is on, with some spots known and the rest left alone so nothing is looked up.
  (env as { geocoderUrl: string }).geocoderUrl = 'http://geocoder.test';
  await db.insert(place).values(
    [
      [59.3, 18.0],
      [59.3, 18.0005],
      [59.301, 18.0005],
      [59.32, 18.1],
      [59.34, 18.02],
      [59.31, 18.0],
    ].map(([lat, lon]) => ({
      key: `${lat?.toFixed(4)},${lon?.toFixed(4)}`,
      address: `Street ${lat} ${lon}`,
    })),
  );
});

afterAll(() => {
  PglitePreparedQuery.prototype.execute = execute;
  vi.useRealTimers();
});

const board = (rows: Awaited<ReturnType<typeof listUnits>>) =>
  rows.map((u) => ({
    name: u.name,
    status: u.status,
    stateMs: u.stateMs,
    address: u.address,
    distanceTodayKm: u.distanceTodayKm,
    engineHours: u.engineHours,
    dataMonthBytes: u.dataMonthBytes,
    dataTotalBytes: u.dataTotalBytes,
    openEvents: u.openEvents,
    fix: u.fix,
    satellites: u.satellites,
  }));

const track = (points: Awaited<ReturnType<typeof trackBetween>>) =>
  points?.map(
    (p) =>
      `${p.at.slice(11, 16)} ${p.position.latitude} ${p.position.longitude} ${p.position.speed}`,
  );
const readings = (read: Awaited<ReturnType<typeof fleetReadings>>) =>
  read.units.map(
    (r) =>
      `${r.unitId}: ${r.sensors.map((s) => `${s.key}=${s.value}`).join(' ')}${r.sensors[0] ? ` @${r.sensors[0].at}` : ''}`,
  );

describe('the board', () => {
  it('answers each unit the same figures', async () => {
    const all = await asked(() => listUnits());
    expect(board(all.value)).toMatchInlineSnapshot(`
      [
        {
          "address": "Street 59.34 18.02",
          "dataMonthBytes": 3500,
          "dataTotalBytes": 43500,
          "distanceTodayKm": 70,
          "engineHours": 4.3,
          "fix": true,
          "name": "a-mover",
          "openEvents": 2,
          "satellites": 9,
          "stateMs": 2460000,
          "status": "moving",
        },
        {
          "address": "Street 59.31 18",
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 0,
          "engineHours": 0,
          "fix": false,
          "name": "b-idle",
          "openEvents": 0,
          "satellites": 2,
          "stateMs": 120000,
          "status": "idle",
        },
        {
          "address": "Street 59.32 18.1",
          "dataMonthBytes": 0,
          "dataTotalBytes": 18,
          "distanceTodayKm": 22.2,
          "engineHours": 1,
          "fix": true,
          "name": "c-parked",
          "openEvents": 1,
          "satellites": 8,
          "stateMs": 10800000,
          "status": "stopped",
        },
        {
          "address": null,
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 0,
          "engineHours": 0,
          "fix": true,
          "name": "d-ghost",
          "openEvents": 0,
          "satellites": 9,
          "stateMs": 172800000,
          "status": "offline",
        },
        {
          "address": null,
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 0,
          "engineHours": 0,
          "fix": false,
          "name": "e-camera",
          "openEvents": 0,
          "satellites": 0,
          "stateMs": 0,
          "status": "stopped",
        },
        {
          "address": null,
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 0,
          "engineHours": 0,
          "fix": false,
          "name": "f-blank",
          "openEvents": 0,
          "satellites": 0,
          "stateMs": 0,
          "status": "offline",
        },
        {
          "address": null,
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 11,
          "engineHours": 1.7,
          "fix": true,
          "name": "g-overlap",
          "openEvents": 0,
          "satellites": 9,
          "stateMs": 3600000,
          "status": "offline",
        },
        {
          "address": null,
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 0,
          "engineHours": 0,
          "fix": true,
          "name": "h-never",
          "openEvents": 0,
          "satellites": 8,
          "stateMs": 14400000,
          "status": "stopped",
        },
        {
          "address": null,
          "dataMonthBytes": 0,
          "dataTotalBytes": 0,
          "distanceTodayKm": 0,
          "engineHours": 0,
          "fix": true,
          "name": "i-always",
          "openEvents": 0,
          "satellites": 9,
          "stateMs": 7200000,
          "status": "moving",
        },
      ]
    `);
  });

  it('answers a named few the way the whole list does', async () => {
    const whole = board(await listUnits());
    const few = await listUnits(['u-c', 'u-a', 'u-g', 'nobody']);
    expect(board(few)).toEqual(
      whole.filter((u) => ['a-mover', 'c-parked', 'g-overlap'].includes(u.name)),
    );
    expect(await listUnits([])).toEqual([]);
  });
});

describe('the nearest units', () => {
  it('lists them nearest first and leaves out one that never sent a fix', async () => {
    expect(await nearestUnits(59.33, 18.03)).toMatchInlineSnapshot(`
      [
        {
          "distanceKm": 1.2,
          "id": "u-a",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "a-mover",
          "plate": "",
          "position": {
            "latitude": 59.34,
            "longitude": 18.02,
          },
          "status": "moving",
        },
        {
          "distanceKm": 2.5,
          "id": "u-g",
          "lastSeenAt": 2026-05-06T11:00:00.000Z,
          "name": "g-overlap",
          "plate": "",
          "position": {
            "latitude": 59.35,
            "longitude": 18.05,
          },
          "status": "offline",
        },
        {
          "distanceKm": 2.8,
          "id": "u-b",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "b-idle",
          "plate": "",
          "position": {
            "latitude": 59.31,
            "longitude": 18,
          },
          "status": "idle",
        },
        {
          "distanceKm": 3.7,
          "id": "u-h",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "h-never",
          "plate": "",
          "position": {
            "latitude": 59.36,
            "longitude": 18.06,
          },
          "status": "stopped",
        },
        {
          "distanceKm": 4.1,
          "id": "u-c",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "c-parked",
          "plate": "",
          "position": {
            "latitude": 59.32,
            "longitude": 18.1,
          },
          "status": "stopped",
        },
        {
          "distanceKm": 5,
          "id": "u-i",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "i-always",
          "plate": "",
          "position": {
            "latitude": 59.37,
            "longitude": 18.07,
          },
          "status": "moving",
        },
        {
          "distanceKm": 395.7,
          "id": "u-d",
          "lastSeenAt": 2026-05-04T12:00:00.000Z,
          "name": "d-ghost",
          "plate": "",
          "position": {
            "latitude": 57.7,
            "longitude": 11.97,
          },
          "status": "offline",
        },
      ]
    `);
    expect(await nearestUnits(59.33, 18.03, 5)).toMatchInlineSnapshot(`
      [
        {
          "distanceKm": 1.2,
          "id": "u-a",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "a-mover",
          "plate": "",
          "position": {
            "latitude": 59.34,
            "longitude": 18.02,
          },
          "status": "moving",
        },
        {
          "distanceKm": 2.5,
          "id": "u-g",
          "lastSeenAt": 2026-05-06T11:00:00.000Z,
          "name": "g-overlap",
          "plate": "",
          "position": {
            "latitude": 59.35,
            "longitude": 18.05,
          },
          "status": "offline",
        },
        {
          "distanceKm": 2.8,
          "id": "u-b",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "b-idle",
          "plate": "",
          "position": {
            "latitude": 59.31,
            "longitude": 18,
          },
          "status": "idle",
        },
        {
          "distanceKm": 3.7,
          "id": "u-h",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "h-never",
          "plate": "",
          "position": {
            "latitude": 59.36,
            "longitude": 18.06,
          },
          "status": "stopped",
        },
        {
          "distanceKm": 4.1,
          "id": "u-c",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "c-parked",
          "plate": "",
          "position": {
            "latitude": 59.32,
            "longitude": 18.1,
          },
          "status": "stopped",
        },
        {
          "distanceKm": 5,
          "id": "u-i",
          "lastSeenAt": 2026-05-06T11:59:54.000Z,
          "name": "i-always",
          "plate": "",
          "position": {
            "latitude": 59.37,
            "longitude": 18.07,
          },
          "status": "moving",
        },
      ]
    `);
  });
});

describe('trips', () => {
  const window = [Date.UTC(2026, 4, 5), Date.UTC(2026, 4, 7)] as const;
  it('lists a unit trips with their addresses, idle time and notes', async () => {
    expect(await tripsBetween('u-a', ...window, NOBODY)).toMatchInlineSnapshot(`
      [
        {
          "avgSpeedKmh": 20,
          "begin": "2026-05-05T23:00:00.000Z",
          "co2Kg": 7.2,
          "distanceKm": 40,
          "driver": null,
          "end": "2026-05-06T01:00:00.000Z",
          "endAddress": null,
          "id": "trip-u-a-1778022000000",
          "idleMs": 0,
          "maxSpeedKmh": 80,
          "note": null,
          "purpose": null,
          "startAddress": "Street 59.3 18",
        },
        {
          "avgSpeedKmh": 30,
          "begin": "2026-05-06T07:00:00.000Z",
          "co2Kg": 5.4,
          "distanceKm": 30,
          "driver": null,
          "end": "2026-05-06T08:00:00.000Z",
          "endAddress": null,
          "id": "trip-u-a-1778050800000",
          "idleMs": 600000,
          "maxSpeedKmh": 80,
          "note": null,
          "purpose": null,
          "startAddress": "Street 59.3 18",
        },
      ]
    `);
    expect(await tripsBetween('u-c', ...window, NOBODY)).toMatchInlineSnapshot(`
      [
        {
          "avgSpeedKmh": 22.2,
          "begin": "2026-05-06T08:00:00.000Z",
          "co2Kg": 3.996,
          "distanceKm": 22.2,
          "driver": null,
          "end": "2026-05-06T09:00:00.000Z",
          "endAddress": null,
          "id": "trip-u-c-1778054400000",
          "idleMs": 300000,
          "maxSpeedKmh": 80,
          "note": null,
          "purpose": null,
          "startAddress": "Street 59.3 18",
        },
      ]
    `);
    expect(await tripsBetween('nobody', ...window, NOBODY)).toBeNull();
  });

  it('draws a track, thinned when it holds more than the cap', async () => {
    const from = at(7).getTime();
    const to = at(12).getTime();
    expect(track(await trackBetween('u-a', from, to))).toMatchInlineSnapshot(`
      [
        "07:00 59.3 18 50",
        "07:10 59.300999999999995 18.0005 50",
        "07:20 59.302 18.001 50",
        "07:30 59.303 18.0015 50",
        "07:40 59.303999999999995 18.002 50",
        "07:50 59.305 18.0025 50",
        "08:00 59.306 18.003 50",
        "11:00 59.3 18 0",
        "11:01 59.3 18 0",
        "11:02 59.3 18 0",
        "11:03 59.3 18 0",
        "11:04 59.3 18 0",
        "11:05 59.3 18 0",
        "11:06 59.3 18 0",
        "11:07 59.3 18 0",
        "11:08 59.3 18 0",
        "11:09 59.3 18 0",
        "11:10 59.3 18 0",
        "11:11 59.3 18 0",
        "11:12 59.3 18 0",
        "11:13 59.3 18 0",
        "11:14 59.3 18 0",
        "11:15 59.3 18 0",
        "11:16 59.3 18 0",
        "11:17 59.3 18 0",
        "11:18 59.3 18 0",
        "11:19 59.3 18 0",
        "11:20 59.309999999999995 18.005 50",
        "11:21 59.311 18.0055 50",
        "11:22 59.312 18.006 50",
        "11:23 59.312999999999995 18.0065 50",
        "11:24 59.314 18.007 50",
        "11:25 59.315 18.0075 50",
        "11:26 59.315999999999995 18.008 50",
        "11:27 59.317 18.0085 50",
        "11:28 59.318 18.009 50",
        "11:29 59.318999999999996 18.0095 50",
        "11:30 59.32 18.01 50",
        "11:31 59.321 18.0105 50",
        "11:32 59.321999999999996 18.011 50",
        "11:33 59.323 18.0115 50",
        "11:34 59.324 18.012 50",
        "11:35 59.324999999999996 18.0125 50",
        "11:36 59.326 18.013 50",
        "11:37 59.327 18.0135 50",
        "11:38 59.327999999999996 18.014 50",
        "11:39 59.329 18.0145 50",
        "11:40 59.33 18.015 50",
        "11:41 59.330999999999996 18.0155 50",
        "11:42 59.331999999999994 18.016 50",
        "11:43 59.333 18.0165 50",
        "11:44 59.333999999999996 18.017 50",
        "11:45 59.334999999999994 18.0175 50",
        "11:46 59.336 18.018 50",
        "11:47 59.336999999999996 18.0185 50",
        "11:48 59.337999999999994 18.019 50",
        "11:49 59.339 18.0195 50",
        "11:50 59.339999999999996 18.02 50",
        "11:51 59.340999999999994 18.0205 50",
        "11:52 59.342 18.021 50",
        "11:53 59.342999999999996 18.0215 50",
        "11:54 59.343999999999994 18.022 50",
        "11:55 59.345 18.0225 50",
        "11:56 59.346 18.023 50",
        "11:57 59.346999999999994 18.0235 50",
        "11:58 59.348 18.024 50",
        "11:59 59.349 18.0245 50",
        "11:59 59.349999999999994 18.025 50",
      ]
    `);
    const cap = limits.trips.trackRows;
    (limits.trips as { trackRows: number }).trackRows = 10;
    try {
      expect(track(await trackBetween('u-a', from, to))).toMatchInlineSnapshot(`
        [
          "07:00 59.3 18 50",
          "11:00 59.3 18 0",
          "11:07 59.3 18 0",
          "11:14 59.3 18 0",
          "11:21 59.311 18.0055 50",
          "11:28 59.318 18.009 50",
          "11:35 59.324999999999996 18.0125 50",
          "11:42 59.331999999999994 18.016 50",
          "11:49 59.339 18.0195 50",
          "11:56 59.346 18.023 50",
        ]
      `);
    } finally {
      (limits.trips as { trackRows: number }).trackRows = cap;
    }
  });
});

describe('sensor readings', () => {
  it('reads every unit from every message, a fix or not, in the fleet order', async () => {
    expect(readings(await fleetReadings(undefined))).toMatchInlineSnapshot(`
      [
        "u-a: speed=50 km/h ignition=On satellites=9 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:59:54.000Z",
        "u-b: speed=0 km/h ignition=On satellites=2 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:59:30.000Z",
        "u-c: speed=0 km/h ignition=Off satellites=8 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:50:00.000Z",
        "u-d: speed=50 km/h ignition=On satellites=9 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-04T11:55:00.000Z",
        "u-e: ",
        "u-f: ",
        "u-g: speed=50 km/h ignition=On satellites=9 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:00:00.000Z",
        "u-h: speed=0 km/h ignition=Off satellites=8 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:00:00.000Z",
        "u-i: speed=50 km/h ignition=On satellites=9 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T12:00:00.000Z",
      ]
    `);
    expect(readings(await fleetReadings(['u-c', 'u-a', 'nobody', 'u-f']))).toMatchInlineSnapshot(`
      [
        "u-a: speed=50 km/h ignition=On satellites=9 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:59:54.000Z",
        "u-c: speed=0 km/h ignition=Off satellites=8 signal=0 altitude=0 m heading=0° odometer=0 km @2026-05-06T11:50:00.000Z",
        "u-f: ",
      ]
    `);
  });

  /// A fleet larger than one page is paged through, never cut: the last page holds the rest.
  it('pages through a fleet larger than a page, and counts every unit', async () => {
    const cap = limits.sensors.units;
    (limits.sensors as { units: number }).units = 3;
    try {
      const [one, two] = [await fleetReadings(undefined), await fleetReadings(undefined, 2)];
      const all = (await db.select({ id: vehicle.id }).from(vehicle)).length;
      expect(all).toBeGreaterThan(3);
      expect(one.units.map((r) => r.unitId)).toEqual(['u-a', 'u-b', 'u-c']);
      expect([one, two].map((p) => [p.total, p.page, p.pageSize])).toEqual([
        [all, 1, 3],
        [all, 2, 3],
      ]);
      expect(two.units.length).toBe(Math.min(3, all - 3));
      const named = await fleetReadings(['u-c', 'u-a', 'nobody', 'u-f'], 1);
      expect(named.total).toBe(3);
    } finally {
      (limits.sensors as { units: number }).units = cap;
    }
  });
});

describe('statements per call', () => {
  it('asks the board the same questions for one unit as for the fleet', async () => {
    const whole = await asked(() => listUnits());
    const one = await asked(() => listUnits(['u-a']));
    expect(whole.statements).toBe(one.statements);
    /// The tenth is the zones' mark, which decides whether the kept zones still hold.
    expect(whole.statements).toBeLessThanOrEqual(10);
  });

  it('asks for the nearest units in one statement', async () => {
    expect((await asked(() => nearestUnits(59.33, 18.03))).statements).toBe(1);
  });

  it('asks for a unit trips in a few statements however many it made', async () => {
    const day = [Date.UTC(2026, 4, 5), Date.UTC(2026, 4, 7)] as const;
    const several = await asked(async () => (await tripsBetween('u-a', ...day, NOBODY)) ?? []);
    const first = several.value[0];
    expect(several.value.length).toBeGreaterThan(1);
    const one = await asked(async () =>
      first
        ? ((await tripsBetween('u-a', Date.parse(first.begin), Date.parse(first.end), NOBODY)) ??
          [])
        : [],
    );
    expect(one.value).toHaveLength(1);
    expect(several.statements).toBe(one.statements);
    /// One of them asks whether the zones that may name a trip's ends have changed.
    expect(several.statements).toBeLessThanOrEqual(8);
  });

  it('asks for a track in two statements, the unit and the fixes', async () => {
    expect(
      (await asked(() => trackBetween('u-a', at(7).getTime(), at(12).getTime()))).statements,
    ).toBe(2);
  });

  // One of the five reads the fleet's template sensors, whether or not any unit follows one.
  it('asks for the readings of the fleet in five statements when every sensor resolves in the newest page', async () => {
    expect((await asked(() => fleetReadings(undefined))).statements).toBe(5);
    expect((await asked(() => fleetReadings(['u-a']))).statements).toBe(5);
  });
});
