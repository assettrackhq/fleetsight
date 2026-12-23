// Deleting a clip puts its row and share links in the trash; the file remains until the item is dropped.
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it } from 'vitest';

const store = mkdtempSync(join(tmpdir(), 'routly-'));
const ports = await import('../../ports/index.js');
const { diskMedia } = await import('../../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { media, recording, shareLink, trash, vehicle } = await import('../../db/schema.js');
const { discardRecording, dropMedia } = await import('./index.js');
const { dropFromTrash, purgeTrash, restoreFromTrash, trashPage } = await import(
  '../trash/index.js'
);

const by = { id: 'u-media', name: 'Kim' };
const START = new Date('2026-12-01T10:00:00.000Z');

await db.insert(vehicle).values({ id: 'veh-trash', ident: 'cam-trash', name: 'Van' });

async function putFile(id: string, patch: Partial<typeof media.$inferInsert> = {}) {
  writeFileSync(join(store, `${id}.mp4`), 'video');
  await db.insert(media).values({
    id,
    key: id,
    ident: 'cam-trash',
    vehicleId: 'veh-trash',
    kind: 'clip',
    source: 'sd',
    channel: 1,
    startedAt: START,
    durationMs: 10_000,
    sizeBytes: 5,
    status: 'ready',
    storageKey: `${id}.mp4`,
    contentType: 'video/mp4',
    fileName: `${id}.mp4`,
    storyKey: id,
    ...patch,
  });
}

async function link(id: string, mediaId: string) {
  await db.insert(shareLink).values({
    id,
    token: `tok-${id}`,
    mediaId,
    passwordHash: 'hash',
    expiresAt: new Date(START.getTime() + 86_400_000),
  });
}

beforeEach(async () => {
  await db.delete(trash);
  await db.delete(shareLink);
  await db.delete(media);
  await db.delete(recording);
});

it('puts a clip and its share link in the trash, keeps the file, restores them and removes the file on drop', async () => {
  await putFile('m1');
  await link('l1', 'm1');

  const gone = await dropMedia('m1', by);
  expect(gone?.map((row) => row.id)).toEqual(['m1']);
  expect(await db.select().from(media).where(eq(media.id, 'm1'))).toEqual([]);
  expect(await db.select().from(shareLink).where(eq(shareLink.id, 'l1'))).toEqual([]);
  expect(existsSync(join(store, 'm1.mp4'))).toBe(true);

  const items = (await trashPage()).items;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: 'media',
    recordId: 'm1',
    label: 'clip 2026-12-01T10:00:00.000Z',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  const restored = await restoreFromTrash(items[0]!.id);
  expect(restored && 'item' in restored).toBe(true);
  expect(await db.select().from(media).where(eq(media.id, 'm1'))).toHaveLength(1);
  expect(await db.select().from(shareLink).where(eq(shareLink.id, 'l1'))).toHaveLength(1);
  expect(existsSync(join(store, 'm1.mp4'))).toBe(true);

  await dropMedia('m1', by);
  const dropped = (await trashPage()).items[0]!;
  expect(await dropFromTrash(dropped.id)).toBe(true);
  expect(existsSync(join(store, 'm1.mp4'))).toBe(false);
});

it('puts the clips of a discarded recording in the trash and keeps the recording', async () => {
  await db
    .insert(recording)
    .values({ id: 'rec-trash', vehicleId: 'veh-trash', ident: 'cam-trash', startedAt: START });
  await putFile('c1', { recordingId: 'rec-trash', storyKey: 'rec-trash', channel: 1 });
  await putFile('c2', { recordingId: 'rec-trash', storyKey: 'rec-trash', channel: 2 });
  const row = (await db.select().from(recording).where(eq(recording.id, 'rec-trash')))[0]!;

  expect(await discardRecording(row, by)).toBe(2);
  expect(await db.select().from(media).where(eq(media.recordingId, 'rec-trash'))).toEqual([]);
  expect(await db.select().from(recording).where(eq(recording.id, 'rec-trash'))).toHaveLength(1);
  expect(
    (await db.select().from(recording).where(eq(recording.id, 'rec-trash')))[0]?.discarded,
  ).toBe(true);

  const items = (await trashPage()).items;
  expect(items.map((item) => item.recordId).sort()).toEqual(['c1', 'c2']);
  expect(items.every((item) => item.kind === 'media')).toBe(true);
  expect(existsSync(join(store, 'c1.mp4'))).toBe(true);
  expect(existsSync(join(store, 'c2.mp4'))).toBe(true);
});

it('keeps a trash row whose file cannot be deleted and purges the rest', async () => {
  await putFile('m-purge-fail');
  await putFile('m-purge-ok');
  await dropMedia('m-purge-fail', by);
  await dropMedia('m-purge-ok', by);
  await db.update(trash).set({ purgeAfter: new Date(Date.now() - 1000) });
  const mediaPort = ports.deps().media;
  const remove = mediaPort.remove;
  mediaPort.remove = async (key) => {
    if (key === 'm-purge-fail.mp4') throw new Error('storage down');
    return remove(key);
  };
  try {
    expect(await purgeTrash()).toBe(1);
  } finally {
    mediaPort.remove = remove;
  }
  expect((await trashPage()).items.map((item) => item.recordId)).toEqual(['m-purge-fail']);
  expect(existsSync(join(store, 'm-purge-fail.mp4'))).toBe(true);
  expect(existsSync(join(store, 'm-purge-ok.mp4'))).toBe(false);
});

it('still drops a trashed clip for a person when the store cannot delete its file', async () => {
  await putFile('m-manual');
  await dropMedia('m-manual', by);
  const item = (await trashPage()).items[0]!;
  const mediaPort = ports.deps().media;
  const remove = mediaPort.remove;
  mediaPort.remove = async () => {
    throw new Error('storage down');
  };
  try {
    await expect(dropFromTrash(item.id)).resolves.toBe(true);
  } finally {
    mediaPort.remove = remove;
  }
  const left = (await trashPage()).items;
  expect(left.map((one) => one.id)).toEqual([item.id]);
  expect(left[0]?.purgeAfter.getTime()).toBeLessThanOrEqual(Date.now());
  expect(await purgeTrash(new Date(Date.now() + 1000))).toBe(1);
  expect((await trashPage()).items).toEqual([]);
});

it('keeps the stored file when the clip is restored before a drop takes its row', async () => {
  await putFile('m-race-restore');
  await dropMedia('m-race-restore', by);
  const item = (await trashPage()).items[0]!;
  const mediaPort = ports.deps().media;
  const remove = mediaPort.remove;
  let removals = 0;
  mediaPort.remove = async (key) => {
    removals += 1;
    return remove(key);
  };
  try {
    const restored = await restoreFromTrash(item.id);
    expect(restored && 'item' in restored).toBe(true);
    expect(await dropFromTrash(item.id)).toBe(false);
    expect(removals).toBe(0);
    expect(existsSync(join(store, 'm-race-restore.mp4'))).toBe(true);
    expect(await db.select().from(media).where(eq(media.id, 'm-race-restore'))).toHaveLength(1);
    expect((await trashPage()).items).toEqual([]);
  } finally {
    mediaPort.remove = remove;
  }
});

/// Resolves with `work`, or rejects once `limit` ms pass without it: a held connection fails the
/// test instead of hanging until the runner's own timeout.
function within<T>(work: Promise<T>, what: string, limit = 2_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error(what)), limit);
  });
  return Promise.race([work, hung]).finally(() => clearTimeout(timer));
}

it('keeps another query moving while the stored file is being removed', async () => {
  await putFile('m-outside');
  await dropMedia('m-outside', by);
  const item = (await trashPage()).items[0]!;
  const mediaPort = ports.deps().media;
  const remove = mediaPort.remove;
  let reachedRemove = () => {};
  const removing = new Promise<void>((done) => (reachedRemove = done));
  let releaseRemove = () => {};
  mediaPort.remove = async (key) => {
    reachedRemove();
    await new Promise<void>((done) => (releaseRemove = done));
    return remove(key);
  };
  try {
    const dropping = dropFromTrash(item.id);
    await removing;
    /// The storage call waits outside any database transaction, so the one PGlite connection is
    /// free for another query while it blocks.
    const rows = await within(
      db
        .select()
        .from(trash)
        .then((found) => found.length),
      'the drop held the database connection across the storage call',
    );
    expect(rows).toBe(1);
    releaseRemove();
    expect(await dropping).toBe(true);
    expect(existsSync(join(store, 'm-outside.mp4'))).toBe(false);
  } finally {
    mediaPort.remove = remove;
    releaseRemove();
  }
});

it('returns null from a restore that waits on a drop already removing the stored file', async () => {
  await putFile('m-race-drop');
  await dropMedia('m-race-drop', by);
  const item = (await trashPage()).items[0]!;
  const mediaPort = ports.deps().media;
  const remove = mediaPort.remove;
  let reachedRemove = () => {};
  const removing = new Promise<void>((done) => (reachedRemove = done));
  let releaseRemove = () => {};
  mediaPort.remove = async (key) => {
    reachedRemove();
    await new Promise<void>((done) => (releaseRemove = done));
    return remove(key);
  };
  try {
    const dropping = dropFromTrash(item.id);
    await removing;
    const restoring = restoreFromTrash(item.id);
    releaseRemove();
    await expect(dropping).resolves.toBe(true);
    await expect(restoring).resolves.toBeNull();
    expect(await db.select().from(media).where(eq(media.id, 'm-race-drop'))).toEqual([]);
    expect(existsSync(join(store, 'm-race-drop.mp4'))).toBe(false);
    expect((await trashPage()).items).toEqual([]);
  } finally {
    mediaPort.remove = remove;
  }
});
