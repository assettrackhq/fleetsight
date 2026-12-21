// Deleting a clip puts its row and share links in the trash; the file remains until the item is dropped.
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it } from 'vitest';

const store = mkdtempSync(join(tmpdir(), 'fleetsight-'));
const ports = await import('../../ports/index.js');
const { diskMedia } = await import('../../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { media, recording, shareLink, trash, vehicle } = await import('../../db/schema.js');
const { discardRecording, dropMedia } = await import('./index.js');
const { dropFromTrash, restoreFromTrash, trashOf } = await import('../trash/index.js');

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

  const items = await trashOf();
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
  const dropped = (await trashOf())[0]!;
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

  const items = await trashOf();
  expect(items.map((item) => item.recordId).sort()).toEqual(['c1', 'c2']);
  expect(items.every((item) => item.kind === 'media')).toBe(true);
  expect(existsSync(join(store, 'c1.mp4'))).toBe(true);
  expect(existsSync(join(store, 'c2.mp4'))).toBe(true);
});
