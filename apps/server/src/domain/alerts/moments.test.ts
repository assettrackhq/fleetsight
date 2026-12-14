// Moments fire as they are stored: an event received and a camera-health reason beginning or
// clearing, each once, checked against the alert's filters at the moment's own time.
import type { AlertBody, IngestBatch, IngestPosition } from '@fleetsight-core/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, event, vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { connectionJob } = await import('../../jobs/connection.js');
const { updateSettings } = await import('../settings/index.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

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

const alarm = (ident: string, key: string, second: number, more: Record<string, unknown> = {}) => ({
  key,
  ident,
  type: 'fatigue',
  severity: 2,
  confidence: 0.9,
  occurredAt: iso(second),
  receivedAt: iso(second),
  lat: 59,
  lon: 18,
  speedKmh: 30,
  source: 'camera',
  ...more,
});

/// Sent a few seconds after the newest thing in it, as a gateway would.
async function send(part: Omit<IngestBatch, 'gateway' | 'sentAt'>, second: number) {
  vi.setSystemTime(at(second + 5));
  return await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), ...part });
}
const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, connected: true, lastSeenAt: at(0) });

const TASK = { kind: 'task', assignee: null, note: '' } as const;
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>) {
  const saved = await saveAlert(
    { name: 'Test', level: 'high', actions: [TASK], edges: ['start'], ...body },
    { id: null, name: 'Tester' },
  );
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
const seen = async (alertId: string) =>
  (await firings(alertId)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);
const only = (id: string) => ({ unitIds: [id], groupIds: [] });

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('fires an event of a listed type once, keyed by its row, and a redelivery fires nothing', async () => {
  await unit('ev');
  const id = await made({ trigger: { kind: 'event', types: ['fatigue'] }, units: only('ev') });
  const part = { events: [alarm('ev', 'a-1', 10), alarm('ev', 'a-2', 20, { type: 'phone' })] };
  await send(part, 20);
  const [stored] = await db.select().from(event).where(eq(event.key, 'ev:a-1'));
  const [one, ...more] = await firings(id);
  expect(more).toEqual([]);
  expect(one).toMatchObject({
    key: `alert:${id}:event:${stored?.id}`,
    edge: 'start',
    status: 'fired',
    at: at(10),
  });
  expect(one?.trigger).toMatchObject({ eventId: stored?.id, type: 'fatigue', speed: 30 });
  expect(
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, one?.id ?? '')),
  ).toHaveLength(1);

  await send(part, 20);
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);
  expect(
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, one?.id ?? '')),
  ).toHaveLength(1);
});

it('holds an event to its channel', async () => {
  await unit('chan');
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'], channel: 2 },
    units: only('chan'),
  });
  await send({ events: [alarm('chan', 'c-1', 10, { channel: 1 })] }, 10);
  await send({ events: [alarm('chan', 'c-2', 20)] }, 20);
  expect(await seen(id)).toEqual([]);
  await send({ events: [alarm('chan', 'c-3', 30, { channel: 2 })] }, 30);
  expect(await seen(id)).toEqual([['start', 30, 'fired']]);
});

it('checks a speed filter at the event, from the fix nearest it when the event has none', async () => {
  await unit('fast');
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('fast'),
    filters: [{ kind: 'speed', test: 'above', above: 50 }],
  });
  await send({ events: [alarm('fast', 'f-1', 10, { speedKmh: 20 })] }, 10);
  await send({ events: [alarm('fast', 'f-2', 20, { speedKmh: 80 })] }, 20);
  await send({ positions: [fix('fast', 30, 90), fix('fast', 60, 10)] }, 60);
  await send({ events: [alarm('fast', 'f-3', 31, { speedKmh: null })] }, 61);
  await send({ events: [alarm('fast', 'f-4', 59, { speedKmh: null })] }, 62);
  expect(await seen(id)).toEqual([
    ['start', 20, 'fired'],
    ['start', 31, 'fired'],
  ]);
});

it('checks a sensor filter at the event against the readings of that time', async () => {
  await unit('door');
  await sensors.createSensor('door', { name: 'Door', type: 'customDigital', formula: 'io.door' });
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('door'),
    filters: [{ kind: 'sensor', sensor: 'Door', test: 'on' }],
  });
  await send(
    { positions: [fix('door', 10, 0, { 'io.door': 1 }), fix('door', 30, 0, { 'io.door': 0 })] },
    30,
  );
  await send({ events: [alarm('door', 'd-1', 20), alarm('door', 'd-2', 40)] }, 40);
  expect(await seen(id)).toEqual([['start', 20, 'fired']]);
});

it('checks a schedule at the event in the install time zone', async () => {
  expect(await updateSettings({ timezone: 'Europe/Stockholm' })).not.toHaveProperty('error');
  await unit('sched');
  /// START is 08:00 UTC, 10:00 in Stockholm.
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('sched'),
    filters: [
      { kind: 'schedule', days: [1, 2, 3, 4, 5, 6, 7], from: '10:00', to: '10:30', inside: true },
    ],
  });
  await send({ events: [alarm('sched', 's-1', 60), alarm('sched', 's-2', 31 * 60)] }, 31 * 60);
  expect(await seen(id)).toEqual([['start', 60, 'fired']]);
  await updateSettings({ timezone: 'UTC' });
});

const health = (ident: string, second: number, more: Record<string, unknown>) => ({
  health: [{ ident, at: iso(second), ...more }],
});

it('fires a camera reason from the notice once when it begins and once when it clears', async () => {
  await unit('card');
  const id = await made({
    trigger: { kind: 'camera', reasons: ['storage', 'channel_lost'] },
    units: only('card'),
    edges: ['start', 'end'],
  });
  await send(health('card', 10, { sd: 'failing' }), 10);
  await send(health('card', 20, { sd: 'failing' }), 20);
  await send(health('card', 30, { lostChannels: [2] }), 30);
  await send(health('card', 40, { sd: 'ok', lostChannels: [] }), 40);
  await send(health('card', 50, { sd: 'ok' }), 50);
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['start', 30, 'fired'],
    ['end', 40, 'fired'],
    ['end', 40, 'fired'],
  ]);
  const keys = (await firings(id)).map((f) => f.key);
  expect(keys).toContain(`alert:${id}:camera:card:storage:${iso(10)}`);
  expect(keys).toContain(`alert:${id}:camera:card:storage:${iso(10)}:end`);
  expect(keys).toContain(`alert:${id}:camera:card:channel_lost:2:${iso(30)}`);
  const end = (await firings(id)).find((f) => f.key.endsWith(`storage:${iso(10)}:end`));
  expect(end?.trigger).toMatchObject({ reason: 'storage', duration: 30 });
});

it('fires a Storage sensor reason once, and a notice beside the sensor fires nothing', async () => {
  await unit('both');
  await sensors.createSensor('both', { name: 'Card', type: 'storage', formula: 'io.card' });
  const id = await made({
    trigger: { kind: 'camera', reasons: ['storage'] },
    units: only('both'),
    edges: ['start', 'end'],
  });
  await send({ positions: [fix('both', 10, 0, { 'io.card': 0 })] }, 10);
  await send(health('both', 15, { sd: 'failing' }), 15);
  expect(await seen(id)).toEqual([]);
  await send({ positions: [fix('both', 20, 0, { 'io.card': 1 })] }, 20);
  await send({ positions: [fix('both', 30, 0, { 'io.card': 1 })] }, 30);
  await send({ positions: [fix('both', 40, 0, { 'io.card': 0 })] }, 40);
  expect(await seen(id)).toEqual([
    ['start', 20, 'fired'],
    ['end', 40, 'fired'],
  ]);
});

it('fires offline once when the sweep closes a quiet connection, and its end when heard again', async () => {
  await unit('gone');
  await db
    .update(vehicle)
    .set({ lastActiveAt: at(0) })
    .where(eq(vehicle.id, 'gone'));
  const id = await made({
    trigger: { kind: 'camera', reasons: ['offline'] },
    units: only('gone'),
    edges: ['start', 'end'],
  });
  const quiet = (limits.connection.sessionIdle + limits.connection.reportGrace) / S;
  vi.setSystemTime(at(quiet + 60));
  await connectionJob.run(new AbortController().signal);
  await connectionJob.run(new AbortController().signal);
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  await send({ positions: [fix('gone', quiet + 120)] }, quiet + 120);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', quiet + 120, 'fired'],
  ]);
});

it('fires offline from an offline notice once', async () => {
  await unit('off');
  const id = await made({ trigger: { kind: 'camera', reasons: ['offline'] }, units: only('off') });
  await send({ positions: [fix('off', 10)] }, 10);
  await send(health('off', 20, { online: false }), 20);
  await send(health('off', 30, { online: false }), 30);
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);
});

it('records an event that arrives past the allowed delay as late, with no action', async () => {
  await unit('slow');
  const id = await made({ trigger: { kind: 'event', types: ['fatigue'] }, units: only('slow') });
  await send({ events: [alarm('slow', 'l-1', 10)] }, 10 + limits.firings.latest / S + 60);
  expect(await seen(id)).toEqual([['start', 10, 'late']]);
  const [late] = await firings(id);
  expect(
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, late?.id ?? '')),
  ).toEqual([]);
});
