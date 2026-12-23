// The sweep deletes in batches, so a file the store cannot delete must neither stop the pass nor
// sit at the front of every later one.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const ports = await import('../../ports/index.js');
const removed: string[] = [];
const stuck = new Set<string>();
ports.install({
  ...ports.deps(),
  media: {
    ...ports.deps().media,
    remove: async (key) => {
      if (stuck.has(key)) throw new Error(`cannot delete ${key}`);
      removed.push(key);
    },
  },
});

const { db } = await import('../../db/client.js');
const { limits } = await import('../../config/limits.js');
const { media, vehicle } = await import('../../db/schema.js');
const { expireClips } = await import('./index.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();

await db.insert(vehicle).values({ id: 'v1', ident: 'dev-1', name: 'Van 1' });

async function clip(n: number) {
  await db.insert(media).values({
    id: `m${n}`,
    key: `gw-${n}`,
    ident: 'dev-1',
    vehicleId: 'v1',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: new Date(NOW.getTime() - 40 * DAY),
    durationMs: 10_000,
    sizeBytes: 1,
    status: 'ready',
    storageKey: `k${n}.mp4`,
    contentType: 'video/mp4',
    fileName: `k${n}.mp4`,
    /// Older numbers expire earlier, so the stuck one is first in line.
    expiresAt: new Date(NOW.getTime() - 1_000_000 + n),
  });
}
const status = async (n: number) =>
  (
    await db
      .select()
      .from(media)
      .where(eq(media.id, `m${n}`))
  )[0]?.status;

it('expires the rest of the pass when one file cannot be deleted', async () => {
  for (const n of [1, 2, 3]) await clip(n);
  stuck.add('k1.mp4');

  expect(await expireClips(NOW)).toBe(2);
  expect(removed).toEqual(['k2.mp4', 'k3.mp4']);
  expect(await status(1)).toBe('ready');
  expect(await status(2)).toBe('gone');
  expect(await status(3)).toBe('gone');
});

it('does not let files that keep failing use up the batch', async () => {
  const batch = limits.retention.batch;
  stuck.clear();
  for (let n = 10; n < 10 + batch - 1; n += 1) {
    await clip(n);
    stuck.add(`k${n}.mp4`);
  }
  await clip(10 + batch);

  await expireClips(NOW);
  expect(await status(10 + batch)).toBe('gone');
  expect(await status(1)).toBe('gone');
});

it('stops a pass once failed deletes have cost more than the time limit', async () => {
  await db.delete(media);
  stuck.clear();
  removed.length = 0;
  for (let n = 1; n <= 5; n += 1) {
    await clip(n);
    stuck.add(`k${n}.mp4`);
  }
  await clip(6);
  const retention = limits.retention as { failedDeleteBudget: number };
  const saved = retention.failedDeleteBudget;
  retention.failedDeleteBudget = 30;
  const { media: store } = ports.deps();
  const remove = store.remove;
  let calls = 0;
  store.remove = async (key) => {
    calls += 1;
    await new Promise((done) => setTimeout(done, 20));
    return remove(key);
  };
  try {
    expect(await expireClips(NOW)).toBe(0);
  } finally {
    store.remove = remove;
    retention.failedDeleteBudget = saved;
  }
  expect(calls).toBeGreaterThanOrEqual(1);
  expect(calls).toBeLessThan(6);
  expect(await status(6)).toBe('ready');
});

it('stops a pass after a batch of instant refusals even when the time budget is untouched', async () => {
  await db.delete(media);
  stuck.clear();
  removed.length = 0;
  const retention = limits.retention as { batch: number };
  const saved = retention.batch;
  retention.batch = 3;
  for (let n = 1; n <= 5; n += 1) {
    await clip(n);
    stuck.add(`k${n}.mp4`);
  }
  const { media: store } = ports.deps();
  const remove = store.remove;
  let calls = 0;
  store.remove = async (key) => {
    calls += 1;
    return remove(key);
  };
  try {
    expect(await expireClips(NOW)).toBe(0);
  } finally {
    store.remove = remove;
    retention.batch = saved;
  }
  expect(calls).toBe(3);
});

it('keeps a clip a hold reached after the sweep picked it', async () => {
  await db.delete(media);
  stuck.clear();
  removed.length = 0;
  for (const n of [1, 2]) await clip(n);
  const { media: store } = ports.deps();
  const remove = store.remove;
  /// The hold lands while the first file is being deleted, after the second was selected.
  store.remove = async (key) => {
    await db
      .update(media)
      .set({ heldUntil: new Date(NOW.getTime() + DAY) })
      .where(eq(media.id, 'm2'));
    return remove(key);
  };
  try {
    expect(await expireClips(NOW)).toBe(1);
  } finally {
    store.remove = remove;
  }
  expect(removed).toEqual(['k1.mp4']);
  expect(await status(2)).toBe('ready');
});
