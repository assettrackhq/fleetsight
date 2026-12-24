// The measured ingest half: synthetic gateway batches for the seeded units, queued through the
// intake queue and drained one at a time. Each batch's latency is its queue write plus the drain
// that applied it; throughput counts positions, not envelope rows.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { sql } from 'drizzle-orm';
import { db } from '../../src/db/client.js';
import type { Unit } from '../../src/demo/fleet.js';
import { drainQueue, queueBatch } from '../../src/domain/ingest/index.js';
import { assertIngestComplete, batchFailure, type QueuedRow } from './check.js';
import type { LoadOptions } from './options.js';
import type { Plan } from './plan.js';
import { type Summary, summarize } from './stats.js';

export interface IngestResult {
  batches: number;
  perBatch: number;
  positions: number;
  applied: number;
  left: number;
  elapsedMs: number;
  positionsPerSecond: number;
  batchesPerSecond: number;
  latencyMs: Summary;
}

async function queueLeft(): Promise<number> {
  const result = await db.execute(sql`select count(*)::int as n from "batch_queue"`);
  const rows = result.rows as Array<{ n?: number | string }>;
  return Number(rows[0]?.n ?? 0);
}

async function queueRows(): Promise<QueuedRow[]> {
  const result = await db.execute(
    sql`select "seq", "tries", "failed_at" as "failedAt", "error" from "batch_queue" order by "seq" limit 20`,
  );
  return (result.rows as QueuedRow[]).map((row) => ({
    seq: Number(row.seq),
    tries: Number(row.tries),
    failedAt: row.failedAt ?? null,
    error: row.error ?? null,
  }));
}

function report(unit: Unit, j: number, at: number, everyS: number): IngestPosition {
  const home = unit.depot.ring[0] ?? [52.23, 21.01];
  const km = (50 * everyS * j) / 3600;
  return {
    ident: unit.ident,
    timestamp: new Date(at).toISOString(),
    receivedAt: new Date(at + 1000).toISOString(),
    'position.latitude': home[0],
    'position.longitude': home[1] + km / 68,
    'position.altitude': 100,
    'position.speed': 50,
    'position.direction': 90,
    'position.satellites': 10,
    params: {
      'position.valid': true,
      'jt808.status': 3,
      'jt808.0x01': Math.round((unit.odometerKm + km) * 10),
      'jt808.0x30': 24,
    },
  } as IngestPosition;
}

export async function runIngest(
  options: LoadOptions,
  plan: Plan,
  fleet: Unit[],
): Promise<IngestResult> {
  const total = options.batches * options.perBatch;
  const sentAt = new Date(plan.at).toISOString();
  const latencies: number[] = [];
  let applied = 0;
  const began = Date.now();
  for (let b = 0; b < options.batches; b += 1) {
    const positions: IngestPosition[] = [];
    for (let k = b * options.perBatch; k < (b + 1) * options.perBatch; k += 1) {
      const unit = fleet[k % fleet.length]!;
      const j = Math.floor(k / fleet.length);
      const at = plan.ingestStart + j * options.everyS * 1000;
      positions.push(report(unit, j, at, options.everyS));
    }
    const batch: IngestBatch = { gateway: 'load', sentAt, positions };
    const at = performance.now();
    await queueBatch(batch);
    const step = await drainQueue();
    if (step !== 1) throw batchFailure(b + 1, options.batches, await queueRows());
    applied += step;
    latencies.push(performance.now() - at);
  }
  const elapsedMs = Date.now() - began;
  const left = await queueLeft();
  assertIngestComplete(options.batches, applied, left);
  return {
    batches: options.batches,
    perBatch: options.perBatch,
    positions: total,
    applied,
    left,
    elapsedMs,
    positionsPerSecond: Math.round((total / Math.max(elapsedMs, 1)) * 1000),
    batchesPerSecond: Math.round((options.batches / Math.max(elapsedMs, 1)) * 1000 * 10) / 10,
    latencyMs: summarize(latencies),
  };
}
