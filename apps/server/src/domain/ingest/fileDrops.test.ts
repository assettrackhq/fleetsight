// Deleting files outlives the row deletion and any one process: the database holds the retry.
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it } from 'vitest';

const store = mkdtempSync(join(tmpdir(), 'routly-file-drops-'));
const ports = await import('../../ports/index.js');
const { diskMedia } = await import('../../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { batchQueue, media, organization, pendingFileDrop } = await import('../../db/schema.js');
const { acrossOrgs, currentOrg } = await import('../../db/org.js');
const { dropFiles, dropSetAside, retryFileDrops } = await import('./index.js');

const file = (key: string) => join(store, key);
const mediaPort = () => ports.deps().media;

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
