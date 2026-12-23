// A media row answering an SD request is owned by the unit that asked for the pull, even when its
// ident names another unit or none: the batch takes that unit's lane so the file cannot race the
// old owner's turn after a rekey or a restore.
import type { IngestBatch } from '@routly/contract';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { sdRequest, vehicle } = await import('../../db/schema.js');
const { unitLane, identLane } = await import('../../adapters/engine/index.js');
const { batchLanes } = await import('./ingestLanes.js');

await db.insert(vehicle).values({ id: 'v-owner', ident: 'cam-owner', name: 'Owner' });
await db.insert(vehicle).values({ id: 'v-moved', ident: 'cam-moved', name: 'Moved' });
await db.insert(sdRequest).values({
  id: 'pull-media',
  vehicleId: 'v-owner',
  channels: [1],
  from: new Date('2026-12-04T22:26:00Z'),
  to: new Date('2026-12-04T22:27:00Z'),
  status: 'running',
  mediaIds: [],
});

const clip = (ident: string, requestId?: string) => ({
  key: `k-${ident}`,
  ident,
  kind: 'clip',
  startedAt: '2026-12-04T08:00:00.000Z',
  durationMs: 10_000,
  sizeBytes: 5,
  status: 'ready',
  storageKey: `s/${ident}.mp4`,
  contentType: 'video/mp4',
  fileName: `${ident}.mp4`,
  ...(requestId ? { requestId } : {}),
});

const batchOf = (media: IngestBatch['media']): IngestBatch => ({
  gateway: 'lanes-test',
  sentAt: '2026-12-04T08:00:01.000Z',
  media,
});

it('takes the pulling unit’s lane from a media requestId, even when the ident names another unit', async () => {
  const { lanes } = await batchLanes(batchOf([clip('cam-moved', 'pull-media')]));
  expect(lanes).toContain(unitLane('v-owner'));
  expect(lanes).toContain(unitLane('v-moved'));
});

it('takes the pulling unit’s lane from a media requestId on its own, with no upload to name it', async () => {
  const { lanes } = await batchLanes(batchOf([clip('cam-nobody', 'pull-media')]));
  expect(lanes).toContain(unitLane('v-owner'));
  expect(lanes).toContain(identLane('cam-nobody'));
});

it('takes no request lane for a media row that names no request, or one nobody owns', async () => {
  const { lanes } = await batchLanes(
    batchOf([clip('cam-nobody'), clip('cam-nobody', 'pull-none')]),
  );
  expect(lanes).toEqual([identLane('cam-nobody')]);
});
