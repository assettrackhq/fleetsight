import type { SensorDef } from '@fleetsight-core/contract';
import { expect, it, vi } from 'vitest';

// `readRows` is what the replay from the first message reads its pages with, `readPage` what the
// look back reads with; the spies count them.
vi.mock('../../ingest/lookBack.js', async (original) => {
  const real = await original<typeof import('../../ingest/lookBack.js')>();
  return { ...real, readRows: vi.fn(real.readRows), readPage: vi.fn(real.readPage) };
});

const { db } = await import('../../../db/client.js');
const { telemetry, vehicle } = await import('../../../db/schema.js');
const { readPage, readRows } = await import('../../ingest/lookBack.js');
const { sensorSeries } = await import('../../ingest/index.js');
const { createSensor } = await import('../../sensors/index.js');
const { sharedSeries } = await import('./clip.js');
const { limits } = await import('../../../config/limits.js');

it('reads a prev() accumulator only a replay from the first message decides as missing on a link', async () => {
  const ident = 'ident-acc';
  await db.insert(vehicle).values({ id: 'veh-acc', name: 'Van', ident });
  // Ten messages a minute apart; the clip covers the last, and its padding the one before.
  const at = (i: number) => new Date(Date.UTC(2026, 4, 8, 9, i));
  await db.insert(telemetry).values(Array.from({ length: 10 }, (_, i) => ({ ident, at: at(i) })));
  const count = (await createSensor('veh-acc', {
    name: 'Count',
    type: 'custom',
    formula: '(prev($[Count]) ?? 0) + 1',
  })) as SensorDef;
  const clip = [{ startedAt: at(9), durationMs: 0 }];
  const from = +at(9) - limits.shares.context;
  const to = +at(9) + limits.shares.context;

  vi.mocked(readRows).mockClear();
  const shared = await sharedSeries({ withMap: true, withSensors: true }, 'veh-acc', clip);
  expect(shared?.points.map((p) => p.values[count.id])).toEqual([undefined, undefined]);
  expect(shared?.points.map((p) => p.values.speed)).toEqual([0, 0]);
  expect(readRows).not.toHaveBeenCalled();

  // A signed-in reader still gets the exact count.
  const exact = await sensorSeries('veh-acc', from, to);
  expect(exact && 'points' in exact && exact.points.map((p) => p.values[count.id])).toEqual([
    9, 10,
  ]);
  expect(readRows).toHaveBeenCalled();
});

it('stops looking back after one page of the most on a link when the parameter is never sent', async () => {
  const ident = 'ident-never';
  await db.insert(vehicle).values({ id: 'veh-never', name: 'Van', ident });
  const at = (i: number) => new Date(Date.UTC(2026, 4, 8, 9, i));
  await db.insert(telemetry).values(Array.from({ length: 30 }, (_, i) => ({ ident, at: at(i) })));
  const last = (await createSensor('veh-never', {
    name: 'Last',
    type: 'custom',
    formula: 'prev(ain.0)',
  })) as SensorDef;
  const most = limits.sensors.lookBackPageMost;
  (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 3;
  try {
    vi.mocked(readPage).mockClear();
    const clip = [{ startedAt: at(29), durationMs: 0 }];
    const shared = await sharedSeries({ withMap: true, withSensors: true }, 'veh-never', clip);
    expect(shared?.points.map((p) => p.values[last.id])).toEqual([undefined, undefined]);
    // A page of `latestPage` (2), then one of the most (3), and no further back.
    expect(vi.mocked(readPage).mock.calls.map(([, size]) => size)).toEqual([2, 3]);
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
});
