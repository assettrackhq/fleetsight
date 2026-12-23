// The measured reads: the same domain calls the routes make for the unit list, a depot's visits,
// the event list and one wide report over the whole seeded history. Each read runs once as a
// warm-up, then the recorded samples.
import { limits } from '../../src/config/limits.js';
import { runReport } from '../../src/domain/dashboards/index.js';
import { searchEvents } from '../../src/domain/events/index.js';
import { listUnits } from '../../src/domain/fleet/index.js';
import { listZones, zoneVisits } from '../../src/domain/zones/index.js';
import type { Plan } from './plan.js';
import { type Summary, summarize } from './stats.js';

export interface ReadsResult {
  samples: number;
  unitList: Summary & { units: number };
  zoneVisits: Summary & { zones: number; visits: number };
  eventList: Summary & { total: number; pageSize: number };
  report: Summary & { rows: number; columns: number; source: string; from: string; to: string };
  totalMs: number;
}

/// One wide report: trips of every unit summed per unit and day across the retained history, with
/// a totals line. The window is the run's, so the same template answers any seeded span.
const TRIPS_TEMPLATE = {
  source: 'trips',
  filter: [{ field: 'kind', op: '=', value: 'trip' }],
  groupBy: ['unit', 'day'],
  metrics: [
    { field: 'began', agg: 'count', as: 'trips' },
    { field: 'distanceKm', agg: 'sum', as: 'distanceKm' },
    { field: 'durationMin', agg: 'sum', as: 'durationMin' },
    { field: 'idleMin', agg: 'sum', as: 'idleMin' },
    { field: 'maxSpeedKmh', agg: 'max', as: 'maxSpeedKmh' },
    { field: 'events', agg: 'sum', as: 'events' },
  ],
  columns: [
    'unit',
    'day',
    'trips',
    'distanceKm',
    'durationMin',
    'idleMin',
    'maxSpeedKmh',
    'events',
  ],
  totals: true,
};

async function measured<T>(
  samples: number,
  run: () => Promise<T>,
): Promise<{ latency: Summary; last: T }> {
  let last = await run();
  const latencies: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    const at = performance.now();
    last = await run();
    latencies.push(performance.now() - at);
  }
  return { latency: summarize(latencies), last };
}

export async function runReads(options: { samples: number }, plan: Plan): Promise<ReadsResult> {
  const started = Date.now();
  const now = new Date(plan.at);
  const units = await measured(options.samples, () => listUnits('UTC', undefined, plan.at));

  const zones = await listZones();
  const visitsPage = limits.pages.listing.size;
  const visits = await measured(options.samples, async () => {
    let total = 0;
    for (const zone of zones) {
      const found = await zoneVisits(zone.id, { offset: 0, limit: visitsPage }, now);
      total += found.total;
    }
    return total;
  });

  const eventPage = String(limits.pages.events.size);
  const events = await measured(options.samples, () =>
    searchEvents({ page: '1', pageSize: eventPage }, 'UTC', now),
  );

  const from = plan.firstDay;
  const to = plan.lastDay;
  const report = await measured(options.samples, async () => {
    const result = await runReport({ spec: { ...TRIPS_TEMPLATE, window: { from, to } } }, 'UTC');
    if ('error' in result) throw new Error(`report failed: ${result.error}`);
    return result;
  });

  return {
    samples: options.samples,
    unitList: { ...units.latency, units: units.last.length },
    zoneVisits: { ...visits.latency, zones: zones.length, visits: visits.last },
    eventList: {
      ...events.latency,
      total: events.last.total,
      pageSize: events.last.pageSize,
    },
    report: {
      ...report.latency,
      rows: report.last.rows.length,
      columns: report.last.columns.length,
      source: TRIPS_TEMPLATE.source,
      from,
      to,
    },
    totalMs: Date.now() - started,
  };
}
