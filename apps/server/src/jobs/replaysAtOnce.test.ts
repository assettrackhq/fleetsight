// A round of recomputes leaves room for the live feed: only so many units recompute at a time.
import { expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { vehicle } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { requestReplay, runReplays, storedFixes } = await import('../adapters/engine/index.js');

const UNITS = ['one', 'two', 'three', 'four', 'five'];

it('recomputes no more units at once than the install allows, and still finishes them all', async () => {
  await db
    .insert(vehicle)
    .values(UNITS.map((id) => ({ id, ident: id, name: id, protocol: 'jt808' as const })));
  for (const id of UNITS) await requestReplay(id, new Date(0));

  let running = 0;
  let most = 0;
  const chunk = storedFixes.chunk;
  const spy = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...asked) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((done) => setTimeout(done, 20));
    try {
      return await chunk(...asked);
    } finally {
      running -= 1;
    }
  });
  try {
    expect(await runReplays()).toBe(UNITS.length);
  } finally {
    spy.mockRestore();
  }
  expect(most).toBe(limits.units.replaysAtOnce);
});
