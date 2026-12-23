import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, interval, setting, vehicle } = await import('../db/schema.js');
const { DAY_MS, HOUR_MS } = await import('../config/time.js');
const { requestReplay, runReplays, storedFixes } = await import('../adapters/engine/index.js');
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
  const chunk = storedFixes.chunk;
  const spy = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (ident, ...rest) => {
    if (ident === 'rp-bad') throw new Error('boom');
    return chunk(ident, ...rest);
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

it('recomputes different units side by side, so one slow chunk does not hold the others', async () => {
  await requestReplay('veh-good', ago(HOUR_MS));
  await requestReplay('veh-bad', ago(HOUR_MS));
  /// The runner takes the oldest ask first: the gated unit has to be that one, or a runner doing
  /// one unit after another would see the other finish and open the gate before it reached the gate.
  await db
    .update(calcState)
    .set({ updatedAt: ago(2 * HOUR_MS) })
    .where(eq(calcState.deviceKey, 'veh-bad'));
  const order: string[] = [];
  let releaseBad = () => {};
  const badGate = new Promise<void>((done) => (releaseBad = done));
  let badBegun = () => {};
  const badStarted = new Promise<void>((done) => (badBegun = done));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error('the second unit waited for the first')), 5_000);
  });
  const chunk = storedFixes.chunk;
  const spy = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (ident, ...rest) => {
    order.push(`${ident}:begin`);
    /// The bad chunk waits for the good chunk to finish its whole call, so the serial runner can
    /// never see bad:end before good:end; a parallel runner starts the good one regardless.
    if (ident === 'rp-bad') {
      badBegun();
      await badGate;
    }
    if (ident === 'rp-good') {
      await badStarted;
      const out = await chunk(ident, ...rest);
      order.push(`${ident}:end`);
      releaseBad();
      return out;
    }
    const out = await chunk(ident, ...rest);
    order.push(`${ident}:end`);
    return out;
  });
  try {
    expect(await Promise.race([runReplays(NOW), hung])).toBe(2);
  } finally {
    clearTimeout(timer);
    spy.mockRestore();
  }
  expect(order.indexOf('rp-bad:begin')).toBeLessThan(order.indexOf('rp-good:end'));
  expect(order.indexOf('rp-bad:begin')).toBeLessThan(order.indexOf('rp-good:begin'));
  expect(order.indexOf('rp-good:end')).toBeLessThan(order.indexOf('rp-bad:end'));
});

it('forgets what the engine remembers past the moment it recomputes from', async () => {
  const later = { at: NOW.toISOString(), lat: 59.33, lon: 18.06 };
  await db.insert(calcState).values([
    { deviceKey: 'veh-good', name: 'geofence-memory', state: { last: later, inside: ['depot'] } },
    { deviceKey: 'veh-good', name: 'gps-harsh-fallback', state: { at: later.at } },
    { deviceKey: 'veh-bad', name: 'geofence-memory', state: { last: later, inside: [] } },
  ]);
  await requestReplay('veh-good', ago(HOUR_MS));

  await runReplays(NOW);

  const left = await db.select().from(calcState).where(eq(calcState.name, 'geofence-memory'));
  expect(left.map((r) => r.deviceKey)).toEqual(['veh-bad']);
  expect(await db.select().from(calcState).where(eq(calcState.name, 'gps-harsh-fallback'))).toEqual(
    [],
  );
});
