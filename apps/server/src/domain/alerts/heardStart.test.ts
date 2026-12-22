// A full recompute that drops intervals from an earlier placed start must feed the heard thread
// from at least that start too, so finished sensor episodes dropped by the drop are written again.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, interval, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays } = await import('../../adapters/engine/index.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

const TRIP = {
  movingKmh: 3,
  stillSeconds: 20,
  minMovingSeconds: 5,
  shortestSeconds: 0,
  leastKm: 0,
  gapMinutes: 1,
  idleShortestSeconds: 30,
};

const fix = (ident: string, second: number, alarm: boolean): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(second),
  'position.latitude': 59.33 + second / 100_000,
  'position.longitude': 18.06,
  'position.speed': 50,
  'position.direction': 45,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1, 'io.alarm': alarm },
});

async function send(ident: string, seconds: number[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(now),
    positions: seconds.map((second) => ({ ...fix(ident, second, false), receivedAt: iso(now) })),
  });
}

async function sendAlarms(ident: string, alarms: [number, boolean][], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(now),
    positions: alarms.map(([second, alarm]) => ({
      ...fix(ident, second, alarm),
      receivedAt: iso(now),
    })),
  });
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('keeps a finished sensor episode when the placed thread starts before the heard one', async () => {
  const id = 'heard-start';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const saved = await saveAlert(
    {
      name: 'Alarm',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    } satisfies AlertBody,
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));

  await sendAlarms(
    id,
    [
      [0, true],
      [42, true],
      [51, false],
    ],
    105,
  );
  await send(id, [103, 116], 118);
  await send(id, [268], 283);
  await send(id, [136], 444);

  for (let n = 0; n < 30 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(444));
  vi.setSystemTime(at(4_000));
  await runSweeps(at(4_000));

  const rows = (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  ).filter((row) => row.type === `alert-${saved.id}`);
  expect(
    rows.map((row) => [(row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]),
  ).toEqual([[0, 42]]);
});

it('merges a sensor episode a sweep closed before the next delayed message arrives', async () => {
  const id = 'swept-heard';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const saved = await saveAlert(
    {
      name: 'Warm',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      trigger: { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    } satisfies AlertBody,
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  const placeless = (second: number, temperature: number): IngestPosition => ({
    ident: id,
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': 0,
    'position.longitude': 0,
    'position.speed': 0,
    'position.direction': 0,
    'position.altitude': 0,
    'position.satellites': 0,
    params: { 'position.valid': true, 'jt808.status': 0, 'io.temperature': temperature },
  });

  vi.setSystemTime(at(294));
  await ingestBatch({ gateway: 't', sentAt: iso(294), positions: [placeless(294, 12)] });
  vi.setSystemTime(at(357));
  await runSweeps(at(357));
  vi.setSystemTime(at(359));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(359),
    positions: [{ ...placeless(299, 9), receivedAt: iso(359) }],
  });
  for (let n = 0; n < 30 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(359));
  vi.setSystemTime(at(4_000));
  await runSweeps(at(4_000));

  const rows = (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  ).filter((row) => row.type === `alert-${saved.id}`);
  expect(
    rows.map((row) => [(row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]),
  ).toEqual([[294, 299]]);
});
