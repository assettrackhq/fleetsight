// A round of recomputes leaves room for the live feed: only so many units recompute at a time.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, vehicle } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { HOUR_MS } = await import('../config/time.js');
const { requestReplay, runReplays, storedFixes } = await import('../adapters/engine/index.js');

const NOW = new Date('2026-05-10T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const IDS = ['q0', 'q1', 'q2', 'q3'];

const flush = async () => {
  for (let n = 0; n < 100; n++) await new Promise<void>((done) => setImmediate(done));
};

const until = async (check: () => boolean, what: string) => {
  for (let tries = 0; tries < 1_000; tries++) {
    if (check()) return;
    await new Promise<void>((done) => setImmediate(done));
  }
  throw new Error(what);
};

it('starts no more units at once than replaysAtOnce allows, oldest ask first', async () => {
  await db.insert(vehicle).values(
    IDS.map((id) => ({
      id: `veh-${id}`,
      ident: `rp-${id}`,
      name: id,
      protocol: 'jt808' as const,
    })),
  );
  const turns = limits.units as { replaysAtOnce: number };
  const saved = turns.replaysAtOnce;
  turns.replaysAtOnce = 2;
  for (const [n, id] of IDS.entries()) {
    await requestReplay(`veh-${id}`, ago(HOUR_MS));
    await db
      .update(calcState)
      .set({ updatedAt: ago((10 - n) * HOUR_MS) })
      .where(eq(calcState.deviceKey, `veh-${id}`));
  }
  const begun: string[] = [];
  const release: (() => void)[] = [];
  const gates = IDS.map(
    () =>
      new Promise<void>((done) => {
        release.push(done);
      }),
  );
  const chunk = storedFixes.chunk;
  const spy = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (ident, ...rest) => {
    if (!ident.startsWith('rp-q')) return chunk(ident, ...rest);
    const at = Number(ident.slice(4));
    begun.push(ident);
    await gates[at];
    return chunk(ident, ...rest);
  });
  try {
    const running = runReplays(NOW);
    await until(() => begun.length >= 2, 'two chunks never started');
    await flush();
    expect(begun).toEqual(['rp-q0', 'rp-q1']);
    release[0]?.();
    await until(() => begun.length >= 3, 'the third chunk never started after the first finished');
    await flush();
    expect(begun).toEqual(['rp-q0', 'rp-q1', 'rp-q2']);
    release[1]?.();
    await until(
      () => begun.length >= 4,
      'the fourth chunk never started after the second finished',
    );
    await flush();
    expect(begun).toEqual(['rp-q0', 'rp-q1', 'rp-q2', 'rp-q3']);
    for (const done of release) done();
    expect(await running).toBe(IDS.length);
  } finally {
    for (const done of release) done();
    turns.replaysAtOnce = saved;
    spy.mockRestore();
  }
});
