// A unit's own trip settings through the live feed, the sweeper and a recompute: each reads the
// unit's values, and a recompute after a change gives the trips live ingestion would have.
import type { IngestPosition } from '@fleetsight/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { interval, sensor, vehicle } = await import('../db/schema.js');
const { ingestBatch } = await import('./ingest/ingest.js');
const { changeUnit } = await import('./fleet/index.js');
const { dropJumps, pendingReplays, runReplays, toMessage } = await import(
  '../adapters/engine/index.js'
);
const { runSweeps } = await import('../jobs/intervals.js');
const { and, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const at = (minute: number) => new Date(START + minute * MIN);
const pos = (ident: string, minute: number, speed: number, ignition = true): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': 59.33 + (speed > 0 ? minute / 1000 : 0),
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': ignition ? 1 : 0 },
});
const span = (ident: string, a: number, b: number, speed: number, ignition = true) =>
  Array.from({ length: b - a + 1 }, (_, i) => pos(ident, a + i, speed, ignition));

async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const unit = async (id: string, trip: Record<string, unknown> = {}) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, trip, protocol: 'jt808' });
const trips = async (id: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((row) => row.type === 'trip')
    .map((row) => [row.begin.getTime(), row.end.getTime()])
    .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));
async function replayAll(id: string) {
  while ((await pendingReplays([id])).has(id)) await runReplays(at(120));
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

/// 20 minutes at 50 km/h, then 20 at 30, then parked: a trip at a floor of 3, two shorter at 40.
const drive = (id: string) => [
  ...span(id, 0, 20, 50),
  ...span(id, 21, 40, 30),
  ...span(id, 41, 60, 0, false),
];

it('ends a trip at the unit’s own gap between messages', async () => {
  for (const [id, trip] of [
    ['gap-default', { stillSeconds: 900 }],
    ['gap-short', { stillSeconds: 900, gapMinutes: 3 }],
  ] as const) {
    await unit(id, trip);
    await send(span(id, 0, 10, 50));
    await send(span(id, 15, 25, 50));
    for (let minute = 26; minute <= 50; minute += 1) await send([pos(id, minute, 0, false)]);
  }
  expect(await trips('gap-default')).toHaveLength(1);
  expect(await trips('gap-short')).toHaveLength(2);
  expect(await pendingReplays(['gap-default', 'gap-short'])).toEqual(new Map());
});

it('sweeps each unit its own gap behind the clock', async () => {
  await unit('sweep-default');
  await unit('sweep-short', { gapMinutes: 2 });
  for (const id of ['sweep-default', 'sweep-short']) await send(span(id, 0, 10, 50));
  await runSweeps(at(20));
  expect(await trips('sweep-default')).toEqual([]);
  expect(await trips('sweep-short')).toHaveLength(1);
});

it('recomputes a changed unit to the trips live ingestion gives with the new setting', async () => {
  await unit('live', { movingKmh: 40 });
  await unit('changed');
  await send(drive('live'));
  await send(drive('changed'));
  expect(await trips('changed')).toHaveLength(1);

  /// Twice in quick succession: one recompute, from every stored message, with the last setting.
  await changeUnit('changed', { trip: { movingKmh: 45 } });
  await changeUnit('changed', { trip: { movingKmh: 40 } });
  const pending = await pendingReplays(['changed']);
  expect([...pending.values()].map((one) => one.from)).toEqual([new Date(0).toISOString()]);
  await replayAll('changed');

  expect(await trips('live')).toHaveLength(1);
  expect(await trips('changed')).toEqual(await trips('live'));
});

it('detects by speed a unit with no Ignition sensor, set to ignition or not', async () => {
  await unit('keyed');
  await unit('keyless');
  await db.delete(sensor).where(and(eq(sensor.vehicleId, 'keyless'), eq(sensor.type, 'ignition')));
  for (const id of ['keyed', 'keyless']) {
    await send(span(id, 0, 10, 50, false));
    for (let minute = 11; minute <= 16; minute += 1) await send([pos(id, minute, 0, false)]);
  }
  expect(await trips('keyed')).toEqual([]);
  expect(await trips('keyless')).toHaveLength(1);
});

it('excuses a jump across a silence as long as the unit’s gap', () => {
  const here = toMessage(pos('jump', 0, 50), 'jump');
  /// 40 km in five minutes is 480 km/h: a bad fix, unless five minutes is a silence for this unit.
  const there = { ...toMessage(pos('jump', 5, 50), 'jump'), lat: 59.33 + 40 / 111.2 };
  expect(dropJumps([here, there], undefined, 15 * MIN)).toEqual([here]);
  expect(dropJumps([here, there], undefined, 3 * MIN)).toEqual([here, there]);
});
