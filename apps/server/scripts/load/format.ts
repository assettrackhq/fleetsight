// Human-readable lines for the load summary; the `--json` mode prints the same result as JSON.
import type { LoadResult } from './run.js';
import type { Summary } from './stats.js';

const sec = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
const ms = (value: number): string => `${value.toFixed(1)} ms`;
const pct = (label: string, value: Summary): string =>
  `${label}: mean ${ms(value.meanMs)}, p50 ${ms(value.p50Ms)}, p95 ${ms(value.p95Ms)}, ` +
  `p99 ${ms(value.p99Ms)}, max ${ms(value.maxMs)}`;

export function formatResult(result: LoadResult): string {
  const { seed, ingest, reads, memory, plan } = result;
  const counts = seed.counts;
  const lines: string[] = [];
  lines.push(
    `load on ${result.database === 'postgres' ? 'postgres' : 'pglite in memory'} ` +
      `(${plan.units} units, ${plan.days} days)`,
  );
  lines.push(
    `seed: ${counts.vehicles} units, ${counts.zones} zones, ${counts.telemetry} positions, ` +
      `${counts.events} events, ${counts.intervals} intervals (${counts.visits} zone visits), ` +
      `${counts.media} media in ${sec(seed.timing.totalMs)} ` +
      `(days ${sec(seed.timing.daysMs)}, sweeps ${sec(seed.timing.sweepsMs)})`,
  );
  lines.push(
    `ingest: ${ingest.batches} batches x ${ingest.perBatch} = ${ingest.positions} positions in ` +
      `${sec(ingest.elapsedMs)} — ${ingest.positionsPerSecond} positions/s, ` +
      `${ingest.batchesPerSecond} batches/s, applied ${ingest.applied}, left ${ingest.left}`,
  );
  lines.push(`  ${pct('batch latency', ingest.latencyMs)}`);
  lines.push(
    `read unit-list: ${reads.samples} samples; ${pct('', reads.unitList).slice(2)} (${reads.unitList.units} units)`,
  );
  lines.push(
    `read zone-visits: ${reads.samples} samples over ${reads.zoneVisits.zones} zones; ` +
      `${pct('', reads.zoneVisits).slice(2)} (${reads.zoneVisits.visits} visits)`,
  );
  lines.push(
    `read event-list: ${reads.samples} samples; ${pct('', reads.eventList).slice(2)} ` +
      `(${reads.eventList.total} events, page ${reads.eventList.pageSize})`,
  );
  lines.push(
    `read report (${reads.report.source} ${reads.report.from}..${reads.report.to}): ` +
      `${reads.samples} samples; ${pct('', reads.report).slice(2)} ` +
      `(${reads.report.rows} rows x ${reads.report.columns} columns)`,
  );
  lines.push(
    `memory: peak RSS ${memory.peakRssMiB.toFixed(1)} MiB, RSS after reads ` +
      `${memory.rssMiB.toFixed(1)} MiB, heap used ${memory.heapUsedMiB.toFixed(1)} MiB`,
  );
  lines.push(`wall: ${sec(result.wallMs)}`);
  return lines.join('\n');
}
