// The history half of the load: a fleet, a stand's depots and whole days of driving ingested
// through the same `ingestBatch` the gateway reaches, so intervals, trips and zone visits exist
// before any read is timed.
import type { IngestBatch } from '@routly/contract';
import { sql } from 'drizzle-orm';
import { DAY_MS } from '../../src/config/time.js';
import { db } from '../../src/db/client.js';
import { answerWithAlerts } from '../../src/demo/alerts.js';
import { writeClips } from '../../src/demo/clips.js';
import { driveDay } from '../../src/demo/drive.js';
import { makeFleet, rng, type Unit } from '../../src/demo/fleet.js';
import { dayRandom } from '../../src/demo/index.js';
import { makeDepots } from '../../src/demo/zones.js';
import { ingestBatch } from '../../src/domain/ingest/index.js';
import { runSweeps } from '../../src/jobs/intervals.js';
import type { LoadOptions } from './options.js';
import { lastMidnightOf, type Plan } from './plan.js';

export interface SeedCounts {
  vehicles: number;
  zones: number;
  telemetry: number;
  events: number;
  intervals: number;
  visits: number;
  media: number;
}

export interface SeedResult {
  fleet: Unit[];
  counts: SeedCounts;
  timing: { fleetMs: number; depotsMs: number; daysMs: number; sweepsMs: number; totalMs: number };
}

async function countOf(table: string): Promise<number> {
  const result = await db.execute(sql`select count(*)::int as n from ${sql.raw(table)}`);
  const rows = result.rows as Array<{ n?: number | string }>;
  return Number(rows[0]?.n ?? 0);
}

async function visitCount(): Promise<number> {
  const result = await db.execute(
    sql`select count(*)::int as n from "interval" where type = 'geofence-visit'`,
  );
  const rows = result.rows as Array<{ n?: number | string }>;
  return Number(rows[0]?.n ?? 0);
}

export async function seedHistory(
  options: LoadOptions,
  plan: Plan,
  report: (text: string) => void,
): Promise<SeedResult> {
  const started = Date.now();
  const fleet = await makeFleet(options.units, rng(options.seed));
  const fleetMs = Date.now() - started;

  const depotsAt = Date.now();
  await makeDepots();
  const depotsMs = Date.now() - depotsAt;

  const startDay = Date.now();
  const lastMidnight = lastMidnightOf(plan);
  for (let back = options.days - 1; back >= 0; back -= 1) {
    const midnight = lastMidnight - back * DAY_MS;
    for (const unit of fleet) {
      const day = driveDay(unit, midnight, dayRandom(options.seed, unit.ident, midnight));
      unit.odometerKm = day.odometerKm;
      if (day.positions.length === 0 && day.health.length === 0) continue;
      const clips = await writeClips(day.media);
      const batch: IngestBatch = {
        gateway: 'load',
        sentAt: new Date(midnight + DAY_MS - 1).toISOString(),
        positions: day.positions,
        events: day.events,
        media: clips,
        health: day.health,
        usage: day.usage,
      };
      await ingestBatch(batch);
    }
    const done = options.days - back;
    if (done === 1 || done % 5 === 0 || done === options.days) {
      report(`seed day ${done}/${options.days}`);
    }
  }
  const daysMs = Date.now() - startDay;

  const sweepsAt = Date.now();
  await runSweeps(new Date(plan.at));
  /// The demo's event alerts put events on the board, so the event list has rows to answer.
  await answerWithAlerts(
    new Date(lastMidnight - (options.days - 1) * DAY_MS),
    fleet.map((unit) => unit.id),
  );
  const sweepsMs = Date.now() - sweepsAt;

  const counts: SeedCounts = {
    vehicles: await countOf('vehicle'),
    zones: await countOf('zone'),
    telemetry: await countOf('telemetry'),
    events: await countOf('event'),
    intervals: await countOf('interval'),
    visits: await visitCount(),
    media: await countOf('media'),
  };
  return {
    fleet,
    counts,
    timing: { fleetMs, depotsMs, daysMs, sweepsMs, totalMs: Date.now() - started },
  };
}
