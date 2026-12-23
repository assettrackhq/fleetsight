// The load's phases in order: seed a retained history, replay ingest batches, then time the heavy
// reads. The jobs timers stay still so nothing else writes while a phase is being measured.
import { install } from '../../src/ports/index.js';
import { openDeps } from '../../src/ports/open.js';
import { type IngestResult, runIngest } from './ingest.js';
import type { LoadOptions } from './options.js';
import { type Plan, planOf } from './plan.js';
import { type ReadsResult, runReads } from './reads.js';
import { type SeedCounts, type SeedResult, seedHistory } from './seed.js';
import { mib, peakRssBytes } from './stats.js';

export interface LoadResult {
  database: 'postgres' | 'pglite';
  options: LoadOptions;
  plan: Plan;
  seed: { counts: SeedCounts; timing: SeedResult['timing'] };
  ingest: IngestResult;
  reads: ReadsResult;
  memory: { peakRssMiB: number; rssMiB: number; heapUsedMiB: number };
  wallMs: number;
}

const database = (): 'postgres' | 'pglite' =>
  process.env.FS_DATABASE_URL?.trim() ? 'postgres' : 'pglite';

export async function runLoad(
  options: LoadOptions,
  report: (text: string) => void,
): Promise<LoadResult> {
  const started = Date.now();
  const opened = await openDeps();
  /// A run is alone on its database; the interval sweeps the seed asks for run explicitly.
  install({ ...opened, jobs: { ...opened.jobs, run: async () => {} } });
  try {
    const plan = planOf(options, Date.now());
    report(
      `database: ${database() === 'postgres' ? 'postgres' : 'pglite in memory'}; ` +
        `${plan.units} units, ${plan.days} days ${plan.firstDay}..${plan.lastDay}, ` +
        `${options.batches} batches x ${options.perBatch} positions`,
    );
    const seeded = await seedHistory(options, plan, report);
    const ingest = await runIngest(options, plan, seeded.fleet);
    const reads = await runReads(options, plan);
    const usage = process.memoryUsage();
    return {
      database: database(),
      options,
      plan,
      seed: { counts: seeded.counts, timing: seeded.timing },
      ingest,
      reads,
      memory: {
        peakRssMiB: mib(peakRssBytes()),
        rssMiB: mib(usage.rss),
        heapUsedMiB: mib(usage.heapUsed),
      },
      wallMs: Date.now() - started,
    };
  } finally {
    await opened.database.close();
  }
}
