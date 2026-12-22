// A heard alert leaves a message without a place out when that message does not carry its sensor, so
// a placeless message lacking the sensor does not end and restart its episode.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert, testAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

function fixes(
  ident: string,
  a: number,
  b: number,
  params: (second: number) => Record<string, number | boolean> = () => ({}),
  step = 10,
): IngestPosition[] {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += step)
    out.push({
      ident,
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': 59.33 + s / 100_000,
      'position.longitude': 18.06,
      'position.speed': 50,
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'jt808.status': 1, ...params(s) },
    });
  return out;
}

const placeless = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'jt808.status': 0, ...params },
});

async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}

const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });

const TASK = { kind: 'task', assignee: null, note: '' } as const;
const body = (trigger: AlertBody['trigger']): AlertBody => ({
  name: 'Test',
  level: 'high',
  actions: [TASK],
  edges: ['start', 'end'],
  trigger,
});

async function made(template: AlertBody, id: string) {
  const saved = await saveAlert(
    { ...template, units: { unitIds: [id], groupIds: [] } },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

const seen = async (alertId: string) =>
  (
    await db
      .select()
      .from(alertFiring)
      .where(eq(alertFiring.alertId, alertId))
      .orderBy(asc(alertFiring.at), asc(alertFiring.edge))
  ).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('ignores a placeless message that lacks the sensor, live, recomputed and tested over history', async () => {
  await unit('temp');
  await sensors.createSensor('temp', {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const template = body({ kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 });
  const id = await made(template, 'temp');
  await send([
    ...fixes('temp', 0, 0, () => ({ 'io.temperature': 9 })),
    placeless('temp', 10, { 'io.alarm': true }),
    ...fixes('temp', 20, 20, () => ({ 'io.temperature': 9 })),
  ]);
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, id));
  await requestReplay('temp', new Date(0));
  for (let n = 0; n < 50 && (await pendingReplays(['temp'])).has('temp'); n += 1)
    await runReplays(at(30));
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, id));
  const tested = await testAlert(template, 'temp', 1, at(30));
  if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
  expect(tested.firings.map((f) => [f.edge, (Date.parse(f.at) - START) / S])).toEqual([
    ['start', 0],
  ]);
});

it('lets a placeless message that carries the sensor start and end its episode', async () => {
  await unit('carry');
  await sensors.createSensor('carry', {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const id = await made(
    body({ kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 }),
    'carry',
  );
  await send([
    placeless('carry', 10, { 'io.temperature': 9 }),
    placeless('carry', 20, { 'io.temperature': 9 }),
    placeless('carry', 30, { 'io.temperature': 5 }),
  ]);
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 20, 'fired'],
  ]);
});

it('ignores only what each of two heard alerts does not carry', async () => {
  await unit('mixed-sensors');
  await sensors.createSensor('mixed-sensors', {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  await sensors.createSensor('mixed-sensors', {
    name: 'Alarm',
    type: 'customDigital',
    formula: 'io.alarm',
  });
  const temp = await made(
    body({ kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 }),
    'mixed-sensors',
  );
  const alarm = await made(body({ kind: 'sensor', sensor: 'Alarm', test: 'on' }), 'mixed-sensors');
  await send([
    ...fixes('mixed-sensors', 0, 0, () => ({ 'io.temperature': 9, 'io.alarm': false })),
    placeless('mixed-sensors', 10, { 'io.alarm': true }),
    ...fixes('mixed-sensors', 20, 20, () => ({ 'io.temperature': 9, 'io.alarm': true })),
    placeless('mixed-sensors', 30, { 'io.temperature': 5 }),
    ...fixes('mixed-sensors', 40, 40, () => ({ 'io.temperature': 5, 'io.alarm': true })),
    ...fixes('mixed-sensors', 50, 50, () => ({ 'io.temperature': 5, 'io.alarm': false })),
  ]);
  expect(await seen(temp)).toEqual([
    ['start', 0, 'fired'],
    ['end', 20, 'fired'],
  ]);
  expect(await seen(alarm)).toEqual([
    ['start', 10, 'fired'],
    ['end', 40, 'fired'],
  ]);
});
