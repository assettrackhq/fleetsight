// Deleting files outlives the row deletion and any one process: the database holds the retry.
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

const store = mkdtempSync(join(tmpdir(), 'routly-file-drops-'));
const ports = await import('../../ports/index.js');
const { diskMedia } = await import('../../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { batchQueue, media, organization, pendingFileDrop } = await import('../../db/schema.js');
const { acrossOrgs, currentOrg } = await import('../../db/org.js');
const { limits } = await import('../../config/limits.js');
const { apply, dropFiles, dropSetAside, keepFileDrops, lockFiles, queueBatch, retryFileDrops } =
  await import('./index.js');

const pooled = it.skipIf(ports.deps().database.singleConnection);

const file = (key: string) => join(store, key);
const mediaPort = () => ports.deps().media;

const upload = (storageKey: string) => ({
  gateway: 'test',
  sentAt: new Date().toISOString(),
  media: [
    {
      ident: 'cam-queue-race',
      key: storageKey,
      kind: 'event_clip' as const,
      startedAt: new Date().toISOString(),
      durationMs: 1_000,
      sizeBytes: 10,
      status: 'ready',
      storageKey,
      contentType: 'video/mp4',
      fileName: storageKey,
    },
  ],
});

beforeEach(async () => {
  await db.delete(pendingFileDrop);
  await db.delete(batchQueue);
  await db.delete(media);
});

it('keeps a refused removal in the durable queue and deletes it after storage recovers', async () => {
  writeFileSync(file('retry.mp4'), 'video');
  const remove = mediaPort().remove;
  let available = false;
  mediaPort().remove = async (key) => {
    if (!available) throw new Error('storage down');
    await remove(key);
  };
  try {
    await dropFiles(['retry.mp4']);
    expect(existsSync(file('retry.mp4'))).toBe(true);
    expect(await db.select().from(pendingFileDrop)).toMatchObject([{ storageKey: 'retry.mp4' }]);
    available = true;
    expect(await retryFileDrops()).toBe(1);
  } finally {
    mediaPort().remove = remove;
  }
  expect(existsSync(file('retry.mp4'))).toBe(false);
  expect(await db.select().from(pendingFileDrop)).toEqual([]);
});

it('retries a batch file after a stop between deleting its row and unlinking it', async () => {
  writeFileSync(file('restart.mp4'), 'video');
  const old = new Date(0);
  await acrossOrgs(() => db.update(organization).set({ deletedAt: old }));
  await db.insert(batchQueue).values({
    batch: { media: [{ storageKey: 'restart.mp4' }] },
    receivedAt: old,
  });
  const remove = mediaPort().remove;
  mediaPort().remove = async () => {
    expect(await db.select().from(batchQueue)).toEqual([]);
    throw new Error('process stopped');
  };
  try {
    expect(await dropSetAside(new Date())).toBe(1);
    expect(existsSync(file('restart.mp4'))).toBe(true);
    // A new process has no in-memory promise to finish: only the committed queue drives this retry.
    mediaPort().remove = remove;
    expect(await retryFileDrops()).toBe(1);
  } finally {
    mediaPort().remove = remove;
    await acrossOrgs(() => db.update(organization).set({ deletedAt: null }));
  }
  expect(existsSync(file('restart.mp4'))).toBe(false);
  expect(await db.select().from(pendingFileDrop)).toEqual([]);
});

it('preserves a key claimed by a queued resend until that resend completes', async () => {
  writeFileSync(file('resend.mp4'), 'video');
  const remove = mediaPort().remove;
  mediaPort().remove = async () => {
    throw new Error('storage down');
  };
  try {
    await dropFiles(['resend.mp4']);
    await db.insert(batchQueue).values({
      batch: { media: [{ storageKey: 'resend.mp4' }] },
      receivedAt: new Date(0),
    });
    mediaPort().remove = remove;
    expect(await retryFileDrops()).toBe(0);
    expect(existsSync(file('resend.mp4'))).toBe(true);
    expect(await db.select().from(pendingFileDrop)).toMatchObject([{ storageKey: 'resend.mp4' }]);
    await db.delete(batchQueue);
    expect(await retryFileDrops()).toBe(1);
  } finally {
    mediaPort().remove = remove;
  }
  expect(existsSync(file('resend.mp4'))).toBe(false);
});

it('admits a replay whose pending upload has not reached storage yet', async () => {
  await keepFileDrops(['pending-upload.mp4']);
  const result = await queueBatch(upload('pending-upload.mp4'));
  expect(result.seq).toBeGreaterThan(0);
  expect(await db.select().from(batchQueue)).toMatchObject([
    { batch: { media: [{ storageKey: 'pending-upload.mp4' }] } },
  ]);
  expect(await db.select().from(pendingFileDrop)).toMatchObject([
    { storageKey: 'pending-upload.mp4' },
  ]);
});

it('never unlinks a file a media row still names when its old removal retries', async () => {
  writeFileSync(file('live.mp4'), 'video');
  const remove = mediaPort().remove;
  mediaPort().remove = async () => {
    throw new Error('storage down');
  };
  try {
    await dropFiles(['live.mp4']);
    await db.insert(media).values({
      id: 'claimed-file',
      orgId: currentOrg(),
      key: 'claimed-file',
      ident: 'camera',
      kind: 'clip',
      startedAt: new Date(),
      storageKey: 'live.mp4',
    });
    mediaPort().remove = remove;
    expect(await retryFileDrops()).toBe(0);
    expect(existsSync(file('live.mp4'))).toBe(true);
    expect(await db.select().from(media).where(eq(media.id, 'claimed-file'))).toHaveLength(1);
    // The new claim supersedes the stale intent, so the file is not removed after that claim goes.
    expect(await db.select().from(pendingFileDrop)).toEqual([]);
  } finally {
    mediaPort().remove = remove;
  }
});

it('reaches newer keys when the first bounded page stays pending', async () => {
  writeFileSync(file('00-stuck.mp4'), 'video');
  writeFileSync(file('99-new.mp4'), 'video');
  const batch = limits.retention.batch;
  const original = mediaPort().remove;
  limits.retention.batch = 1;
  mediaPort().remove = async (key) => {
    if (key === '00-stuck.mp4') throw new Error('storage down');
    await original(key);
  };
  try {
    await keepFileDrops(['00-stuck.mp4', '99-new.mp4']);
    expect(await retryFileDrops()).toBe(1);
  } finally {
    mediaPort().remove = original;
    limits.retention.batch = batch;
  }
  expect(existsSync(file('00-stuck.mp4'))).toBe(true);
  expect(existsSync(file('99-new.mp4'))).toBe(false);
  expect(await db.select().from(pendingFileDrop)).toMatchObject([{ storageKey: '00-stuck.mp4' }]);
});

it('stops failed removals when their elapsed-time budget is spent', async () => {
  const original = mediaPort().remove;
  const batch = limits.retention.failedDeleteBudget;
  limits.retention.failedDeleteBudget = 100;
  const ticks = [0, 60, 60, 120];
  let at = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => ticks[at++] ?? 1_000);
  const attempted: string[] = [];
  mediaPort().remove = async (key) => {
    attempted.push(key);
    throw new Error('storage refused the removal');
  };
  try {
    await keepFileDrops(['budget-1.mp4', 'budget-2.mp4', 'budget-3.mp4']);
    expect(await retryFileDrops()).toBe(0);
    expect(attempted).toEqual(['budget-1.mp4', 'budget-2.mp4']);
    expect(await db.select().from(pendingFileDrop)).toHaveLength(3);
  } finally {
    limits.retention.failedDeleteBudget = batch;
    mediaPort().remove = original;
    clock.mockRestore();
  }
});

/// PGlite's one connection serializes the transactions without testing the advisory-lock fence.
pooled('a media claim holds deletion until it commits', async () => {
  writeFileSync(file('claim-race.mp4'), 'video');
  const original = mediaPort().remove;
  mediaPort().remove = async () => {
    throw new Error('storage down');
  };
  await dropFiles(['claim-race.mp4']);
  expect(await db.select().from(pendingFileDrop)).toMatchObject([{ storageKey: 'claim-race.mp4' }]);
  let release = () => {};
  let started = () => {};
  const ready = new Promise<void>((done) => (started = done));
  const attempted: string[] = [];
  mediaPort().remove = async (key) => void attempted.push(key);
  const writer = db.transaction(async () => {
    await apply({
      media: [
        {
          ident: 'cam-claim',
          key: 'claim-race',
          kind: 'event_clip',
          startedAt: new Date().toISOString(),
          storageKey: 'claim-race.mp4',
        },
      ],
    } as never);
    started();
    await new Promise<void>((done) => (release = done));
  });
  try {
    await ready;
    const retrying = retryFileDrops();
    await new Promise((done) => setTimeout(done, 25));
    expect(attempted).toEqual([]);
    release();
    await writer;
    expect(await retrying).toBe(0);
    expect(attempted).toEqual([]);
  } finally {
    release();
    await writer;
    mediaPort().remove = original;
  }
  expect(existsSync(file('claim-race.mp4'))).toBe(true);
  expect(attempted).toEqual([]);
});

pooled('a queued resend holds deletion until it commits', async () => {
  writeFileSync(file('resend-race.mp4'), 'video');
  const original = mediaPort().remove;
  mediaPort().remove = async () => {
    throw new Error('storage down');
  };
  await dropFiles(['resend-race.mp4']);
  expect(await db.select().from(pendingFileDrop)).toMatchObject([
    { storageKey: 'resend-race.mp4' },
  ]);
  let release = () => {};
  let started = () => {};
  const ready = new Promise<void>((done) => (started = done));
  const attempted: string[] = [];
  const writer = db.transaction(async () => {
    /// The public queue takes this fence before writing the same resend row.
    await lockFiles(['resend-race.mp4']);
    await db.insert(batchQueue).values({
      batch: { media: [{ storageKey: 'resend-race.mp4' }] },
      receivedAt: new Date(0),
    });
    started();
    await new Promise<void>((done) => (release = done));
  });
  mediaPort().remove = async (key) => void attempted.push(key);
  try {
    await ready;
    const retrying = retryFileDrops();
    await new Promise((done) => setTimeout(done, 25));
    expect(attempted).toEqual([]);
    release();
    await writer;
    expect(await retrying).toBe(0);
    expect(attempted).toEqual([]);
  } finally {
    release();
    await writer;
    await db.delete(batchQueue);
    mediaPort().remove = original;
  }
  expect(existsSync(file('resend-race.mp4'))).toBe(true);
  expect(attempted).toEqual([]);
});

pooled('a removal commits before a resend takes the admission fence', async () => {
  const key = 'removed-before-resend.mp4';
  writeFileSync(file(key), 'video');
  await keepFileDrops([key]);
  const original = mediaPort().remove;
  let releaseRemove = () => {};
  let unlinked = () => {};
  const deleted = new Promise<void>((done) => (unlinked = done));
  mediaPort().remove = async (storageKey) => {
    await original(storageKey);
    unlinked();
    await new Promise<void>((done) => (releaseRemove = done));
  };
  const retrying = retryFileDrops();
  let admission: Promise<unknown> | undefined;
  try {
    await deleted;
    admission = queueBatch(upload(key));
    // Admission waits out the removal transaction rather than observing its half-finished unlink.
    await new Promise((done) => setTimeout(done, 25));
    expect(await db.select().from(batchQueue)).toEqual([]);
    releaseRemove();
    await expect(retrying).resolves.toBe(1);
    await expect(admission).resolves.toMatchObject({ seq: expect.any(Number) });
    expect(await db.select().from(batchQueue)).toMatchObject([
      { batch: { media: [{ storageKey: key }] } },
    ]);
    expect(await db.select().from(pendingFileDrop)).toEqual([]);
  } finally {
    releaseRemove();
    await admission?.catch(() => {});
    await retrying;
    await db.delete(batchQueue);
    mediaPort().remove = original;
  }
});
