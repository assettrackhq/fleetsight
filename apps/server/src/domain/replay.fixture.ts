// A unit's stream sent fix by fix, and what its recomputes leave, for the replay tests.
import type { IngestPosition } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, vi } from 'vitest';
import {
  pendingReplays,
  requestReplay,
  runReplays,
  storedFixes,
} from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { interval } from '../db/schema.js';
import { runSweeps } from '../jobs/intervals.js';
import { ingestBatch } from './ingest/index.js';
import { createZone } from './zones/index.js';

export const START = Date.UTC(2026, 4, 4, 8, 0, 0);
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const units = limits.units;
const { replayChunk, replayLookBack, replayChunksPerSweep, replayMostFailures } = units;

/// Fakes the clock for every test of the file, and puts back the limits and spies a test changed.
export function onAFakeClock() {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => {
    Object.assign(units, {
      ...{ replayChunk, replayLookBack, replayChunksPerSweep, replayMostFailures },
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
}

export type Fix = { at: number; lat: number; speed: number; on?: boolean };

const position = (ident: string, { at, lat, speed, on = true }: Fix): IngestPosition => ({
  ident,
  timestamp: new Date(at).toISOString(),
  receivedAt: new Date(at).toISOString(),
  'position.latitude': lat,
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': on ? 1 : 0 },
});

export async function send(ident: string, fixes: Fix[], clock: number) {
  vi.setSystemTime(clock);
  const positions = fixes.map((fix) => position(ident, fix));
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}

export async function finish(id: string, now: number) {
  for (let n = 0; n < 1000; n++) {
    await runReplays(new Date(now));
    if (!(await pendingReplays([id])).has(id)) return;
  }
  throw new Error('the recompute never ended');
}

/// The first fix each recompute of the unit fed, while `work` runs; a new zone has the units of the
/// tests before recomputed beside it.
export async function startsOf(id: string, work: () => Promise<void>): Promise<number[]> {
  const read = storedFixes.chunk;
  const starts: number[] = [];
  const spy = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await read(...args);
    if (args[0] === id && !args[2] && args[3] > 1 && rows[0])
      starts.push(Date.parse(rows[0].timestamp));
    return rows;
  });
  await work();
  spy.mockRestore();
  return starts;
}

export const intervalsOf = async (id: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((row) => row.type !== 'connectivity')
    .map((row) => ({
      what: `${row.type}:${row.partitionKey}`,
      begin: row.begin.toISOString(),
      end: row.end.toISOString(),
      metrics: row.metrics,
    }))
    .sort((a, b) => a.what.localeCompare(b.what) || a.begin.localeCompare(b.begin));

/// What a recompute over everything stored leaves, after what the live feed left.
export async function whole(id: string, now: number) {
  await requestReplay(id, new Date(0));
  await finish(id, now);
  await runSweeps(new Date(now));
  return intervalsOf(id);
}

export const zone = async (name: string, lat: number, radiusM: number) => {
  const shape = { kind: 'circle', lat, lon: 18.06, radiusM };
  const saved = await createZone({ name, colour: '#336699', shape }, null);
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  return saved.id;
};
