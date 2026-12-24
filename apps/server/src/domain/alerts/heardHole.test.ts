// A sensor alert's recompute that goes around a hole: what was asked for before the hole joins it.
import type { IngestPosition } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  pendingReplays,
  requestReplay,
  runReplays,
  storedMessages,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState, interval, vehicle } from '../../db/schema.js';
import { runSweeps } from '../../jobs/intervals.js';
import { ingestBatch } from '../ingest/index.js';
import { createSensor } from '../sensors/index.js';
import { saveAlert } from './index.js';

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const at = (minute: number) => new Date(START + minute * 60_000);
const { units } = limits;
const kept = { ...units };
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  Object.assign(units, kept);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/// The alarm is on through the first ten minutes of each hour. Only the last hour and the late message
/// at 7:05 have a place, so a recompute of both threads is asked for there.
const placed = (minute: number) => minute >= 660 || minute === 425.5;
const message = (ident: string, minute: number): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': placed(minute) ? 59.33 : 0,
  'position.longitude': placed(minute) ? 18.06 : 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': placed(minute), 'io.alarm': minute % 60 < 10 },
});

async function send(ident: string, minutes: number[], clock: number) {
  vi.setSystemTime(at(clock));
  const positions = minutes.map((minute) => message(ident, minute));
  await ingestBatch({ gateway: 't', sentAt: at(clock).toISOString(), positions });
}

async function finish(id: string, clock: number) {
  for (let n = 0; n < 200; n++) {
    await runReplays(at(clock));
    if (!(await pendingReplays([id])).has(id)) return;
  }
  throw new Error('the recompute never ended');
}

it('fills a hole with messages that came late from before it', async () => {
  const id = 'heard-late-before-hole';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  await createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const saved = await saveAlert(
    {
      name: 'Alarm',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start'],
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: [id], groupIds: [] },
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  const begins = async () =>
    (await db.select().from(interval).where(eq(interval.vehicleId, id)))
      .filter((row) => row.type === `alert-${saved.id}`)
      .map((row) => (row.begin.getTime() - START) / 60_000)
      .sort((a, b) => a - b);
  const all = Array.from({ length: 12 * 20 }, (_, i) => Math.floor(i / 20) * 60 + (i % 20));
  const missing = (minute: number) => Math.floor(minute / 60) === 2;
  await send(
    id,
    all.filter((minute) => !missing(minute)),
    720,
  );
  await finish(id, 720);

  Object.assign(units, { replayChunk: 10, replayMostFailures: 1 });
  const { chunk } = storedMessages;
  const broken = vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    const rows = await chunk(...args);
    if (args[0] === id && rows.some((row) => Date.parse(row.timestamp) === at(305).getTime()))
      throw new Error('unreadable');
    return rows;
  });
  await send(id, [245.5], 721);
  await finish(id, 721);
  /// The recompute of the next late message goes around the hole and is stopped part way.
  await send(id, [425.5], 722);
  Object.assign(units, { replayChunksPerSweep: 1 });
  for (let n = 0; n < 20 && !(await pendingReplays([id])).get(id)?.heard?.next; n++)
    await runReplays(at(722));
  expect((await pendingReplays([id])).get(id)?.heard?.cuts).toBeDefined();
  await send(id, all.filter(missing), 723);
  Object.assign(units, { replayChunksPerSweep: 100 });
  await finish(id, 723);

  broken.mockRestore();
  await send(id, [665.5], 724);
  await finish(id, 724);
  await runSweeps(at(800));
  const live = await begins();
  const left = await db.select().from(calcState).where(eq(calcState.deviceKey, id));
  expect(left.map((row) => row.name).filter((name) => name.startsWith('replay'))).toEqual([]);
  expect(live).toContain(120);
  await requestReplay(id, new Date(0));
  await finish(id, 800);
  await runSweeps(at(800));
  expect(live).toEqual(await begins());
}, 30_000);
