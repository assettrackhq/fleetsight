import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, interval, setting, vehicle } = await import('../db/schema.js');
const { DAY_MS, HOUR_MS } = await import('../config/time.js');
const { jobContext, requestReplay, runReplays } = await import('../adapters/engine/index.js');
const { runSweeps } = await import('./intervals.js');

const NOW = new Date('2026-05-10T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const asked = async () =>
  (await db.select().from(calcState).where(eq(calcState.name, 'replay'))).map((r) => r.deviceKey);

await db.insert(vehicle).values([
  { id: 'veh-bad', name: 'Bad', ident: 'rp-bad' },
  { id: 'veh-good', name: 'Good', ident: 'rp-good' },
]);

it('goes on to the other units and to the sweeps when one unit cannot be recomputed', async () => {
  await requestReplay('veh-bad', ago(HOUR_MS));
  await requestReplay('veh-good', ago(HOUR_MS));
  const range = jobContext.telemetry.range;
  const spy = vi
    .spyOn(jobContext.telemetry, 'range')
    .mockImplementation(async (ident, from, to) => {
      if (ident === 'rp-bad') throw new Error('boom');
      return range(ident, from, to);
    });
  try {
    const done = await runSweeps(NOW);
    expect(done.replayed).toBe(1);
    expect(done.sweep.vehiclesChecked).toBeGreaterThan(0);
    expect(await asked()).toEqual(['veh-bad']);
  } finally {
    spy.mockRestore();
  }
  expect(await runReplays(NOW)).toBe(1);
  expect(await asked()).toEqual([]);
});

it('never recomputes further back than the install keeps its fixes', async () => {
  await db.insert(setting).values({ key: 'retentionDays', value: 2 });
  const row = (id: string, begin: Date) => ({
    id,
    vehicleId: 'veh-good',
    type: 'idling',
    begin,
    end: new Date(begin.getTime() + 10 * 60_000),
    metrics: {},
  });
  await db
    .insert(interval)
    .values([row('rp-kept', ago(3 * DAY_MS)), row('rp-redone', ago(DAY_MS))]);
  await requestReplay('veh-good', ago(5 * DAY_MS));

  await runReplays(NOW);

  expect((await db.select().from(interval)).map((r) => r.id)).toEqual(['rp-kept']);
});
