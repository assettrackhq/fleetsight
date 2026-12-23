// One gateway batch reads the settings and the unit sensors it needs once, and the batch after a
// change reads the changed values rather than a copy kept from before.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { asc, eq } from 'drizzle-orm';
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, vehicle } = await import('../../db/schema.js');
const { saveAlert } = await import('../alerts/index.js');
const { changeSensor, createSensor } = await import('../sensors/index.js');
const { updateSettings } = await import('../settings/index.js');
const { ingestBatch } = await import('./ingest.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

const queries: string[] = [];
const execute = PglitePreparedQuery.prototype.execute;
beforeAll(() => {
  PglitePreparedQuery.prototype.execute = function (
    this: { queryString: string },
    ...args: Parameters<typeof execute>
  ) {
    queries.push(this.queryString.replace(/\s+/g, ' '));
    return execute.apply(this as never, args);
  } as typeof execute;
});
afterAll(() => {
  PglitePreparedQuery.prototype.execute = execute;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at(5));
});
afterEach(() => vi.useRealTimers());

const TASK = { kind: 'task', assignee: null, note: '' } as const;
const fix = (ident: string, second: number, speed = 0, params: Record<string, number> = {}) =>
  ({
    ident,
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': 59.33,
    'position.longitude': 18.06,
    'position.speed': speed,
    'position.direction': 0,
    'position.altitude': 20,
    params: { 'position.valid': true, ...params },
  }) as IngestPosition;
const alarm = (ident: string, key: string, second: number) => ({
  key,
  ident,
  type: 'fatigue',
  severity: 2,
  confidence: 0.9,
  occurredAt: iso(second),
  receivedAt: iso(second),
  lat: 59,
  lon: 18,
  speedKmh: 0,
  source: 'camera',
});
const only = (id: string) => ({ unitIds: [id], groupIds: [] });

async function send(part: Omit<IngestBatch, 'gateway' | 'sentAt'>, second: number) {
  vi.setSystemTime(at(second + 5));
  return await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), ...part });
}

async function made(body: Parameters<typeof saveAlert>[0]) {
  const saved = await saveAlert(body, { id: null, name: 'Tester' });
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));

it('reads the settings and the unit sensors once in one batch', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'one-v', ident: 'one', name: 'One', connected: true, lastSeenAt: at(0) });
  await createSensor('one-v', { name: 'Door', type: 'customDigital', formula: 'io.door' });
  await made({
    name: 'Fast',
    level: 'high',
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: only('one-v'),
    edges: ['start', 'end'],
    actions: [TASK],
  });
  await made({
    name: 'Door',
    level: 'high',
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('one-v'),
    edges: ['start'],
    filters: [
      { kind: 'sensor', sensor: 'Door', test: 'on' },
      { kind: 'schedule', days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '23:59', inside: true },
    ],
    actions: [TASK],
  });
  const batch: IngestBatch = {
    gateway: 't',
    sentAt: iso(10),
    positions: [fix('one', 10, 100, { 'io.door': 1 })],
    events: [alarm('one', 'one-1', 10)],
  };
  vi.setSystemTime(at(15));
  queries.length = 0;
  await ingestBatch(batch);
  const setting = queries.filter((q) => q.includes('from "setting"'));
  const sensorRows = queries.filter(
    (q) => q.includes('from "sensor"') && !q.includes('exists (select 1 from "sensor"'),
  );
  const templates = queries.filter((q) => q.includes('inner join "sensor_template"'));
  expect(setting).toHaveLength(1);
  expect(sensorRows).toHaveLength(1);
  expect(templates).toHaveLength(1);
});

it('applies a settings change to the next batch', async () => {
  expect(await updateSettings({ timezone: 'Europe/Stockholm' })).not.toHaveProperty('error');
  await db
    .insert(vehicle)
    .values({ id: 'zone-v', ident: 'zone', name: 'Zone', connected: true, lastSeenAt: at(0) });
  const alertId = await made({
    name: 'Ten',
    level: 'high',
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('zone-v'),
    edges: ['start'],
    filters: [
      { kind: 'schedule', days: [1, 2, 3, 4, 5, 6, 7], from: '10:00', to: '10:30', inside: true },
    ],
    actions: [TASK],
  });
  /// 08:00 UTC is 10:00 in Stockholm, inside the window; it is outside it in UTC.
  await send({ events: [alarm('zone', 'z-1', 10)] }, 10);
  expect(await firings(alertId)).toHaveLength(1);
  expect(await updateSettings({ timezone: 'UTC' })).not.toHaveProperty('error');
  await send({ events: [alarm('zone', 'z-2', 60)] }, 60);
  expect(await firings(alertId)).toHaveLength(1);
});

it('applies a sensor change to the next batch', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'sens-v', ident: 'sens', name: 'Sens', connected: true, lastSeenAt: at(0) });
  const door = await createSensor('sens-v', {
    name: 'Door',
    type: 'customDigital',
    formula: 'io.door',
  });
  if (!door || 'error' in door) throw new Error(JSON.stringify(door));
  const alertId = await made({
    name: 'Door',
    level: 'high',
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('sens-v'),
    edges: ['start'],
    filters: [{ kind: 'sensor', sensor: 'Door', test: 'on' }],
    actions: [TASK],
  });
  await send(
    {
      positions: [fix('sens', 10, 0, { 'io.door': 1 }), fix('sens', 40, 0, { 'io.door': 1 })],
      events: [alarm('sens', 's-1', 20)],
    },
    40,
  );
  expect(await firings(alertId)).toHaveLength(1);
  expect(await changeSensor('sens-v', door.id, { formula: 'io.other' })).not.toHaveProperty(
    'error',
  );
  await send(
    {
      positions: [
        fix('sens', 50, 0, { 'io.door': 1, 'io.other': 0 }),
        fix('sens', 80, 0, { 'io.door': 1, 'io.other': 0 }),
      ],
      events: [alarm('sens', 's-2', 60)],
    },
    80,
  );
  expect(await firings(alertId)).toHaveLength(1);
});
