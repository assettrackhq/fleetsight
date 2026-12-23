// A row that has not begun records every batch the live feed did not feed, even after live moves
// past it; a begun row still records none newer than what it judged.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays } = await import('../../adapters/engine/index.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq, inArray } = await import('drizzle-orm');

const { limits } = await import('../../config/limits.js');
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
const TASK = { kind: 'task', assignee: null, note: '' } as const;

async function unit(id: string) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
}

async function made(id: string, trigger: AlertBody['trigger']) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges: ['start'],
      units: { unitIds: [id], groupIds: [] },
      trigger,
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

const fix = (
  ident: string,
  second: number,
  speed: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(second),
  'position.latitude': 59.33 + second / 100_000,
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 45,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1, ...params },
});

const placeless = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(second),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  'position.satellites': 0,
  params: { 'position.valid': true, 'jt808.status': 0, ...params },
});

async function send(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(now),
    positions: positions.map((p) => ({ ...p, receivedAt: iso(now) })),
  });
}

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));

const startAt = async (alertId: string, second: number) => {
  const firing = (await firings(alertId)).find(
    (row) => row.edge === 'start' && row.at.getTime() === at(second).getTime(),
  );
  if (!firing) return undefined;
  const actions = await db
    .select()
    .from(alertAction)
    .where(inArray(alertAction.firingId, [firing.id]));
  return { status: firing.status, actions: actions.length };
};

async function finish(id: string, now: number) {
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
});
afterEach(() => vi.useRealTimers());

it('records a held sensor batch that was newer than live before live later passed it', async () => {
  const id = 'unbegun-sensor';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' });
  await send([fix(id, 0, 0, { 'io.alarm': false }), fix(id, 46, 105, { 'io.alarm': false })], 47);
  await send([placeless(id, 36, { 'io.temperature': 4 })], 51);
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);
  await send([fix(id, 70, 0, { 'io.alarm': false })], 75);
  await send([fix(id, 80, 0, { 'io.alarm': false }), fix(id, 101, 105, { 'io.alarm': true })], 169);
  await send([placeless(id, 278, { 'io.alarm': true, 'io.temperature': 12 })], 279);
  await finish(id, 500);
  expect(await startAt(alarm, 101)).toEqual({ status: 'fired', actions: 1 });
});

it('records a held speed batch on a unit with no sensor alert before live later passed it', async () => {
  const id = 'unbegun-speed';
  await unit(id);
  const speed = await made(id, { kind: 'speed', test: 'above', above: 90 });
  await send([fix(id, 0, 0), fix(id, 46, 0)], 47);
  await send([fix(id, 36, 0)], 51);
  expect((await pendingReplays([id])).has(id)).toBe(true);
  await send([fix(id, 70, 0)], 75);
  await send([fix(id, 80, 0), fix(id, 101, 105)], 169);
  await send([fix(id, 278, 0)], 279);
  await finish(id, 500);
  expect(await startAt(speed, 101)).toEqual({ status: 'fired', actions: 1 });
});
