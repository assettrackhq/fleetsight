import type { SensorDef } from '@fleetsight-core/contract';
import { expect, it, vi } from 'vitest';

// `readRows` is what the replay from the first message reads its pages with; the spy counts them.
vi.mock('../../ingest/lookBack.js', async (original) => {
  const real = await original<typeof import('../../ingest/lookBack.js')>();
  return { ...real, readRows: vi.fn(real.readRows) };
});

const { db } = await import('../../../db/client.js');
const { telemetry, vehicle } = await import('../../../db/schema.js');
const { readRows } = await import('../../ingest/lookBack.js');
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
