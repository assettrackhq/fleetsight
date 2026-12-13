// How fast intake applies batches: queues a backlog shaped like the gateway's (FS_BATCH_MAX rows,
// one report per unit every --every seconds) and times the intake draining it. Run by hand against
// an empty database, never in CI:
//   FS_DATABASE_URL=… npx tsx scripts/load-ingest.ts --units 100 --batches 100 --per 100
// Without FS_DATABASE_URL it measures PGlite in memory.
import type { IngestBatch, IngestPosition } from '@fleetsight-core/contract';
import { count } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { batchQueue } from '../src/db/schema.js';
import { makeFleet, rng } from '../src/demo/fleet.js';
import { drainQueue, queueBatch } from '../src/domain/ingest/index.js';
import { install } from '../src/ports/index.js';
import { openDeps } from '../src/ports/open.js';

const flag = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`);
  const n = at < 0 ? Number.NaN : Number(process.argv[at + 1]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const units = flag('units', 100);
const batches = flag('batches', 100);
const per = flag('per', 100);
const everyS = flag('every', 10);

process.env.FS_DATABASE_DIR ??= 'memory://';
const opened = await openDeps();
/// The intake job is not started: the backlog is built first and drained once, on a clock.
install({ ...opened, jobs: { ...opened.jobs, run: async () => {} } });

const fleet = await makeFleet(units, rng(7));
const total = batches * per;
const rounds = Math.ceil(total / units);
const start = Date.now() - rounds * everyS * 1000 - 60_000;

/// Unit i's j-th report: driving east at 50 km/h with the ignition on, one report every --every s.
function report(i: number, j: number): IngestPosition {
  const unit = fleet[i];
  if (!unit) throw new Error(`no unit ${i}`);
  const home = unit.depot.ring[0] ?? [52.23, 21.01];
  const at = new Date(start + j * everyS * 1000);
  const km = (50 * everyS * j) / 3600;
  return {
    ident: unit.ident,
    timestamp: at.toISOString(),
    receivedAt: new Date(at.getTime() + 1000).toISOString(),
    'position.latitude': home[0],
    'position.longitude': home[1] + km / 68,
    'position.altitude': 100,
    'position.speed': 50,
    'position.direction': 90,
    'position.satellites': 10,
    params: {
      'position.valid': true,
      'engine.ignition.status': true,
      'vehicle.mileage': unit.odometerKm + km,
      'gsm.signal.level': 24,
    },
  } as IngestPosition;
}

/// Reports in time order, units interleaved, cut into batches of --per as the gateway cuts them.
const queued = Date.now();
for (let b = 0; b < batches; b += 1) {
  const positions: IngestPosition[] = [];
  for (let k = b * per; k < (b + 1) * per; k += 1)
    positions.push(report(k % units, Math.floor(k / units)));
  const batch: IngestBatch = { gateway: 'load', sentAt: new Date().toISOString(), positions };
  await queueBatch(batch);
}
const queuedMs = Date.now() - queued;

const before = (await db.select({ n: count() }).from(batchQueue))[0]?.n ?? 0;
const t0 = Date.now();
const applied = await drainQueue();
const ms = Date.now() - t0;
const left = (await db.select({ n: count() }).from(batchQueue))[0]?.n ?? 0;

const line = {
  database: process.env.FS_DATABASE_URL ? 'postgres' : 'pglite',
  units,
  batches,
  perBatch: per,
  queuedRows: before,
  applied,
  left,
  queueMsPerBatch: +(queuedMs / batches).toFixed(1),
  drainMs: ms,
  msPerBatch: +(ms / Math.max(applied, 1)).toFixed(1),
  reportsPerSecond: Math.round((total / ms) * 1000),
  /// The fleet this rate keeps up with at one report per unit every --every seconds.
  unitsAtEvery: Math.round((total / ms) * 1000 * everyS),
};
console.log(JSON.stringify(line));
await opened.database.close();
process.exit(0);
