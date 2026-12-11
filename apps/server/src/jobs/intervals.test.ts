import { beforeAll, describe, expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { interval, telemetry, vehicle } = await import('../db/schema.js');
const { runSweeps } = await import('./intervals.js');
const { jobContext } = await import('../adapters/engine/index.js');

const BASE = new Date('2026-05-04T08:00:00.000Z');
const AT = (minute: number) => new Date(BASE.getTime() + minute * 60_000);

beforeAll(async () => {
  await db.insert(vehicle).values([
    { id: 'veh-1', name: 'Van', ident: 'ident-1' },
    // `ident` is NOT NULL in the schema, so "no tracker" is the empty string here.
    { id: 'veh-2', name: 'Spare', ident: '' },
  ]);

  await db.insert(telemetry).values(
    Array.from({ length: 8 }, (_, minute) => ({
      ident: 'ident-1',
      at: AT(minute),
      lat: 52.5 + minute / 1000,
      lon: 13.4,
      speedKmh: minute === 0 || minute === 7 ? 0 : 40,
      acc: minute !== 0 && minute !== 7,
      headingDeg: 90,
      altitudeM: 34,
      odometerKm: 1000 + minute,
      satellites: 9,
      rssi: -60,
    })),
  );
});

describe('job context', () => {
  it('tracked returns only the vehicle that has an ident, with the tenant set', async () => {
    const tracked = await jobContext.devices.tracked();
    expect(tracked).toEqual([{ deviceId: 'veh-1', tenantId: 'fleetsight-core', ident: 'ident-1' }]);
  });

  it('latestPositions gives the newest row per ident in the engine shape', async () => {
    const positions = await jobContext.telemetry.latestPositions(['ident-1']);

    expect([...positions.keys()]).toEqual(['ident-1']);
    const latest = positions.get('ident-1');
    expect(latest).toBeDefined();
    expect(latest?.timestamp).toBe(AT(7).toISOString());
    expect(typeof latest?.timestamp).toBe('string');
    expect(latest?.ignition).toBe(0);
    expect(latest?.speed).toBe(0);
    expect(latest?.mileage).toBe(1007);

    const busiest = await jobContext.telemetry.latestPositions(['ident-1', 'ident-unknown']);
    expect(busiest.size).toBe(1);

    const empty = await jobContext.telemetry.latestPositions([]);
    expect(empty.size).toBe(0);
  });

  it('range returns rows ascending and excludes a row exactly at the right edge', async () => {
    const rows = await jobContext.telemetry.range('ident-1', AT(1), AT(3));

    expect(rows.map((row) => row.timestamp)).toEqual([AT(1).toISOString(), AT(2).toISOString()]);
    expect(rows[0]?.ignition).toBe(1);
    expect(rows[0]?.speed).toBe(40);
  });

  it('identWindows gives one window for the identified vehicle and none for the other', async () => {
    expect(await jobContext.devices.identWindows('veh-1', AT(0), AT(10))).toEqual([
      { ident: 'ident-1', from: AT(0), to: AT(10) },
    ]);
    expect(await jobContext.devices.identWindows('veh-2', AT(0), AT(10))).toEqual([]);
    expect(await jobContext.devices.identWindows('veh-missing', AT(0), AT(10))).toEqual([]);
  });

  it('removeEngineWritten deletes the window and leaves the row outside it', async () => {
    await db.insert(interval).values([
      {
        id: 'int-in',
        vehicleId: 'veh-1',
        type: 'idling',
        begin: AT(2),
        end: AT(4),
        metrics: {},
      },
      {
        id: 'int-out',
        vehicleId: 'veh-1',
        type: 'idling',
        begin: AT(30),
        end: AT(31),
        metrics: {},
      },
    ]);

    const removed = await jobContext.intervals.removeEngineWritten('veh-1', AT(1), AT(5));

    expect(removed).toBe(1);
    const left = await db.select({ id: interval.id }).from(interval);
    expect(left.map((row) => row.id)).toEqual(['int-out']);
  });

  it('runSweeps sweeps the one tracked vehicle', async () => {
    const done = await runSweeps(new Date('2026-05-04T09:00:00.000Z'));

    expect(done.sweep.vehiclesChecked).toBe(1);
  });
});
