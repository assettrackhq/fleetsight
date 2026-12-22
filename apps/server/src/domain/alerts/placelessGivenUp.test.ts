// What a recompute keeps and where it goes on when a thread is given up or has nothing left to read.
import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, calcState, interval, telemetry, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { limits } = await import('../../config/limits.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays, storedMessages } = await import(
  '../../adapters/engine/index.js'
);
const { failedTurn } = await import('../../adapters/engine/replayStore.js');
const { eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const at = (second: number) => new Date(START + second * 1_000);
const iso = (second: number) => at(second).toISOString();

const message = (ident: string, second: number, placed: boolean, alarm = false) =>
  ({
    ident,
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': placed ? 59.33 + second / 10_000 : 0,
    'position.longitude': placed ? 18.06 : 0,
    'position.speed': placed ? 50 : 0,
    'position.direction': 0,
    'position.altitude': 0,
    params: { 'position.valid': true, 'jt808.status': placed ? 1 : 0, 'io.alarm': alarm },
  }) satisfies IngestPosition;

async function send(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({ gateway: 't', sentAt: iso(now), positions });
}

/// A unit with an alarm sensor and an alert on it, as if both were there from the start.
async function watched(id: string) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: [id], groupIds: [] },
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
}

const row = async (id: string) => (await pendingReplays([id])).get(id);
const put = async (id: string, state: Record<string, unknown>) => {
  await db.delete(calcState).where(eq(calcState.deviceKey, id));
  await db.insert(calcState).values({ deviceKey: id, name: 'replay', state });
};

const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
const kept = { ...units };
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  Object.assign(units, kept);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('goes on from the new message, not the failed chunk, after a thread is given up', async () => {
  await watched('stuck');
  await put('stuck', {
    from: iso(0),
    ask: 'one',
    next: iso(100),
    after: true,
    began: iso(0),
    heard: { next: iso(20), after: true, givenUp: true },
  });
  await requestReplay('stuck', at(200));
  expect(await row('stuck')).toMatchObject({
    ask: 'one',
    next: iso(100),
    heard: { next: iso(200), after: false, givenUp: false },
  });

  await put('stuck', {
    from: iso(0),
    ask: 'two',
    next: iso(20),
    after: true,
    began: iso(0),
    givenUp: true,
    heard: { next: iso(100), after: true },
  });
  await requestReplay('stuck', at(200));
  expect(await row('stuck')).toMatchObject({
    ask: 'two',
    next: iso(200),
    after: false,
    givenUp: false,
    heard: { next: iso(100) },
  });
  /// A late message restarts both, but not from the chunk that was given up.
  await put('stuck', {
    from: iso(0),
    ask: 'three',
    next: iso(100),
    after: true,
    began: iso(0),
    heard: { next: iso(20), after: true, givenUp: true },
  });
  await requestReplay('stuck', at(60));
  expect((await row('stuck'))?.from).toBe(iso(60));
});

it('restarts a unit without places near a late message, not at the start', async () => {
  await watched('noplace');
  await send(
    Array.from({ length: 12 }, (_, i) => message('noplace', i * 10, false)),
    115,
  );
  Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 1 });
  await requestReplay('noplace', new Date(0));
  await runReplays(at(115));
  await runReplays(at(115));
  const heardAt = (await row('noplace'))?.heard?.next;
  expect(heardAt).toBe(iso(50));
  await requestReplay('noplace', at(45));
  expect((await row('noplace'))?.from).toBe(iso(45));
});

it('keeps the trips of a restarted recompute that is given up before its first chunk', async () => {
  await watched('restarted');
  await db.insert(interval).values({
    vehicleId: 'restarted',
    type: 'trip',
    begin: at(10),
    end: at(50),
    id: 'restarted-trip',
    partitionKey: '2026-05',
    metrics: {},
  });
  await put('restarted', {
    from: iso(60),
    ask: 'again',
    began: iso(0),
    failures: limits.units.replayMostFailures - 1,
  });
  await failedTurn('restarted', 'again', new Error('alerts broke'), at(100));
  expect(await row('restarted')).toBeUndefined();
  const left = await db.select().from(interval).where(eq(interval.vehicleId, 'restarted'));
  expect(left.map((one) => one.type)).toEqual(['trip']);
});

it('hears stored messages that have no received time', async () => {
  await watched('older');
  await send([message('older', 0, true)], 5);
  await db.update(telemetry).set({ receivedAt: null }).where(eq(telemetry.ident, 'older'));
  expect(await storedMessages.chunk('older', at(0), false, 10)).toHaveLength(1);
});

it('keeps the newest reading of a unit whose clock runs ahead', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'ahead', ident: 'ahead', name: 'ahead', protocol: 'jt808' });
  const reading = (second: number, came: number, km: number) => ({
    ...message('ahead', second, false),
    receivedAt: iso(came),
    params: { 'position.valid': true, 'jt808.status': 0, 'jt808.0x01': km },
  });
  /// The stored message came ten minutes before its own stamp; an older one follows it late.
  const odometer = async () =>
    (await db.select().from(vehicle).where(eq(vehicle.id, 'ahead')))[0]?.mileageKm;
  await send([reading(10, 10, 5000)], 10);
  const first = await odometer();
  expect(first).toBeGreaterThan(0);
  await db
    .update(telemetry)
    .set({ receivedAt: at(-600) })
    .where(eq(telemetry.ident, 'ahead'));
  await send([reading(5, 20, 1000)], 20);
  expect(await odometer()).toBe(first);
});
