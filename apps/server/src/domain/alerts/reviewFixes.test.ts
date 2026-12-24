// A recompute's heard chunk rolls back with its row when a turn fails, and a direct live feed on a
// heard-only decision still feeds the placed fixes it brought and records them on the row.
import type { AlertBody, IngestPosition } from '@routly/contract';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./index.js', async (original) => {
  const real = await original<typeof import('./index.js')>();
  return { ...real, fireTransitions: vi.fn(real.fireTransitions) };
});

const { db } = await import('../../db/client.js');
const { alert, alertFiring, interval, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert, fireTransitions } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { alertsFor, feed, pendingReplays, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

const placeless = (ident: string, second: number, alarm: boolean): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'jt808.status': 0, 'io.alarm': alarm },
});

const TASK = { kind: 'task', assignee: null, note: '' } as const;
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>, id: string) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      ...body,
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

async function watched(id: string) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  return made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
}

async function sendLate(positions: IngestPosition[], now: Date) {
  vi.setSystemTime(now);
  await ingestBatch({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: positions.map((p) => ({ ...p, receivedAt: now.toISOString() })),
  });
}

const seen = async (alertId: string) =>
  (
    await db
      .select()
      .from(alertFiring)
      .where(eq(alertFiring.alertId, alertId))
      .orderBy(asc(alertFiring.at), asc(alertFiring.edge))
  ).map((f) => [f.edge, f.at.getTime(), f.status]);

const intervalsOf = async (id: string, alertId: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .map((row) => ({
      type: row.type === `alert-${alertId}` ? 'alert' : row.type,
      begin: row.begin.getTime(),
      end: row.end.getTime(),
      metrics: row.metrics,
    }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

async function replay(id: string, now: Date) {
  for (let n = 0; n < 50 && (await pendingReplays([id])).has(id); n += 1) await runReplays(now);
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.mocked(fireTransitions).mockRestore();
  vi.useRealTimers();
});

it('rolls a failed heard chunk back so intervals and firings match an undisturbed recompute once', async () => {
  const clean = await watched('clean-turn');
  await sendLate([placeless('clean-turn', 100, true)], at(105));
  await sendLate([placeless('clean-turn', 50, true), placeless('clean-turn', 60, true)], at(105));
  await replay('clean-turn', at(200));
  const expectedFirings = await seen(clean);
  const expectedIntervals = await intervalsOf('clean-turn', clean);
  expect(expectedFirings.filter(([, stamp]) => stamp === at(50).getTime())).toHaveLength(1);

  const broken = await watched('broken-turn');
  await sendLate([placeless('broken-turn', 100, true)], at(105));
  await sendLate([placeless('broken-turn', 50, true), placeless('broken-turn', 60, true)], at(105));
  vi.mocked(fireTransitions).mockRejectedValueOnce(new Error('turn failed after feed'));
  await replay('broken-turn', at(200));
  expect(await seen(broken)).toEqual(expectedFirings);
  expect(await intervalsOf('broken-turn', broken)).toEqual(expectedIntervals);
});

it('feeds placed fixes and saves their judged pair on a heard-only decision called directly', async () => {
  const id = 'direct-feed';
  await db.insert(vehicle).values({
    id,
    ident: id,
    name: id,
    protocol: 'jt808',
    trip: {
      movingKmh: 3,
      stillSeconds: 5,
      minMovingSeconds: 0,
      shortestSeconds: 0,
      leastKm: 0,
      gapMinutes: 15,
      idleShortestSeconds: 0,
    },
  });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const heard = await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  const speed = await made(
    { trigger: { kind: 'speed', test: 'above', above: 90 }, edges: ['start'] },
    id,
  );
  const covering = await alertsFor([id]);
  const message = (second: number, speedKmh: number, placed: boolean): NormalizedMessage => ({
    deviceId: id,
    ident: id,
    timestamp: at(second),
    serverTimestamp: at(second),
    lat: placed ? 59.33 + second / 100_000 : null,
    lon: placed ? 18.06 : null,
    altitude: 20,
    speed: placed ? speedKmh : null,
    course: 0,
    satellites: null,
    hdop: null,
    positionValid: placed,
    ignition: false,
    movement: null,
    gsmSignal: null,
    batteryVoltage: null,
    externalVoltage: null,
    fuelLevel: null,
    mileage: null,
    rawData: {},
  });
  const placed = {
    vehicleId: id,
    organizationId: id,
    messages: [message(15, 100, true)],
  };
  const heardInput = {
    vehicleId: id,
    organizationId: id,
    messages: [message(16, 0, false)],
  };
  const made_ = await feed(
    [placed],
    [heardInput],
    new Map([[id, { at: at(10), lat: 59.33, lon: 18.06 }]]),
    new Map([[id, at(20)]]),
    covering,
    at(25),
  );
  expect(made_.map((t) => t.type)).toContain(`alert-${speed}:start`);
  const row = (await pendingReplays([id])).get(id);
  expect(row).toMatchObject({
    heardOnly: true,
    live: at(15).toISOString(),
    liveFrom: at(15).toISOString(),
  });
  expect(heard).toBeTruthy();
});
