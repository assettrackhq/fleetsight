import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  units: [] as unknown[][],
  visits: [] as unknown[][],
  events: [] as unknown[][],
  report: [] as unknown[][],
  sweeps: [] as unknown[][],
}));

vi.mock('../../src/domain/fleet/index.js', () => ({
  listUnits: async (...args: unknown[]) => {
    calls.units.push(args);
    return [];
  },
}));
vi.mock('../../src/domain/zones/index.js', () => ({
  listZones: async () => [{ id: 'zone-1' }],
  zoneVisits: async (...args: unknown[]) => {
    calls.visits.push(args);
    return { total: 0, visits: [] };
  },
}));
vi.mock('../../src/domain/events/index.js', () => ({
  searchEvents: async (...args: unknown[]) => {
    calls.events.push(args);
    return { events: [], total: 0, page: 1, pageSize: 50 };
  },
}));
vi.mock('../../src/domain/dashboards/index.js', () => ({
  runReport: async (...args: unknown[]) => {
    calls.report.push(args);
    return { rows: [], columns: [] };
  },
}));
vi.mock('../../src/db/client.js', () => ({
  db: { execute: async () => ({ rows: [{ n: 0, total: 0 }] }) },
}));
vi.mock('../../src/demo/alerts.js', () => ({ answerWithAlerts: async () => {} }));
vi.mock('../../src/demo/clips.js', () => ({ writeClips: async () => [] }));
vi.mock('../../src/demo/drive.js', () => ({
  driveDay: () => ({
    positions: [],
    events: [],
    media: [],
    health: [],
    usage: [],
    odometerKm: 0,
  }),
}));
vi.mock('../../src/demo/fleet.js', () => ({
  makeFleet: async () => [],
  rng: () => () => 0.5,
}));
vi.mock('../../src/demo/index.js', () => ({ dayRandom: () => () => 0.5 }));
vi.mock('../../src/demo/zones.js', () => ({ makeDepots: async () => {} }));
vi.mock('../../src/domain/ingest/index.js', () => ({ ingestBatch: async () => ({}) }));
vi.mock('../../src/jobs/intervals.js', () => ({
  runSweeps: async (...args: unknown[]) => {
    calls.sweeps.push(args);
  },
}));

import { parseOptions } from './options.js';
import { planOf } from './plan.js';
import { runReads } from './reads.js';
import { seedHistory } from './seed.js';

describe('load wiring', () => {
  it('hands the reference moment to sweeps and reads instead of the wall clock', async () => {
    const options = parseOptions(['--units', '1', '--days', '2', '--samples', '1']);
    const plan = planOf(options, options.at);

    await seedHistory(options, plan, () => {});
    expect(calls.sweeps).toHaveLength(1);
    const sweptAt = calls.sweeps[0]?.[0] as Date;
    expect(sweptAt).toBeInstanceOf(Date);
    expect(sweptAt.getTime()).toBe(plan.at);

    await runReads({ samples: 1 }, plan);
    expect(calls.units.at(-1)?.[2]).toBe(plan.at);
    expect(calls.visits.length).toBeGreaterThan(0);
    for (const args of calls.visits) expect((args[2] as Date).getTime()).toBe(plan.at);
    for (const args of calls.events) expect((args[2] as Date).getTime()).toBe(plan.at);
    expect(calls.report.at(-1)?.[1]).toBe('UTC');
  });
});
