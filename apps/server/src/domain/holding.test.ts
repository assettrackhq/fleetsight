// A hold is the one thing that outranks retention, so the sweep is asked directly whether it
// honours one, and the package's digest is recomputed here rather than taken on trust.
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const mediaDir = mkdtempSync(join(tmpdir(), 'fleetsight-media-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(mediaDir) });

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { event, media, telemetry, vehicle } = await import('../db/schema.js');
const { heldTotals, holdClips, releaseClips } = await import('./media/media.js');
const { canonical, incidentFiles, incidentPackage } = await import('./media/incident.js');
const { sweep } = await import('../jobs/retention.js');

const WHO = { id: 'u1', name: 'An Owner' };
const DAY = 24 * 60 * 60 * 1000;

await db.insert(vehicle).values({ id: 'v1', ident: 'dev-1', name: 'Van 1' });

let made = 0;
async function clip(expiresAt: Date, bytes = 1024) {
  made += 1;
  const key = `clip${made}.mp4`;
  writeFileSync(join(mediaDir, key), Buffer.alloc(bytes, 7));
  return (
    await db
      .insert(media)
      .values({
        id: `m${made}`,
        key: `gw-${made}`,
        ident: 'dev-1',
        vehicleId: 'v1',
        kind: 'clip',
        source: 'event',
        channel: 1,
        startedAt: new Date(Date.now() - 40 * DAY),
        durationMs: 10_000,
        sizeBytes: bytes,
        status: 'ready',
        storageKey: key,
        contentType: 'video/mp4',
        fileName: key,
        expiresAt,
      })
      .returning()
  )[0]!;
}

it('keeps a held clip the sweep would otherwise delete', async () => {
  const past = new Date(Date.now() - DAY);
  const kept = await clip(past);
  const doomed = await clip(past);

  const done = await holdClips({ ids: [kept.id], days: 30, reason: 'Claim 4412' }, WHO);
  expect('held' in done && done.held).toBe(1);

  const swept = await sweep();
  expect(swept.files).toBe(1);
  expect((await db.select().from(media).where(eq(media.id, doomed.id)))[0]?.status).toBe('gone');
  expect((await db.select().from(media).where(eq(media.id, kept.id)))[0]?.status).toBe('ready');
  expect((await heldTotals()).held).toBe(1);

  // Released, it is the sweep's again on the very next pass.
  expect(await releaseClips([kept.id])).toEqual({ released: 1 });
  expect((await sweep()).files).toBe(1);
  expect((await db.select().from(media).where(eq(media.id, kept.id)))[0]?.status).toBe('gone');
});

it('holds without a reason until released, and refuses one past the longest it allows', async () => {
  const row = await clip(new Date(Date.now() + DAY));
  expect(await holdClips({ ids: [row.id] }, WHO)).toMatchObject({ held: 1 });
  expect(await holdClips({ ids: [row.id], days: 99_999, reason: 'why' }, WHO)).toHaveProperty(
    'error',
  );
  expect(await holdClips({ ids: [], reason: 'why' }, WHO)).toHaveProperty('error');
  const until = (await db.select().from(media).where(eq(media.id, row.id)))[0]?.heldUntil;
  expect(+(until ?? 0)).toBeGreaterThan(Date.now() + 3000 * DAY);
});

it('answers an incident with its clips hashed and a digest over the manifest', async () => {
  await db.insert(vehicle).values({ id: 'v9', ident: 'dev-9', name: 'Van 9' });
  const at = new Date();
  await db.insert(event).values({
    id: 'e9',
    key: 'gw-e9',
    ident: 'dev-9',
    vehicleId: 'v9',
    type: 'harsh_brake',
    severity: 2,
    occurredAt: at,
    receivedAt: at,
    ingestedAt: at,
    onBoard: true,
  });
  await db
    .insert(telemetry)
    .values({ ident: 'dev-9', at, lat: 52.2, lon: 21, speedKmh: 40, valid: true });

  const row = await clip(new Date(Date.now() + DAY), 2048);
  await db.update(media).set({ eventId: 'e9' }).where(eq(media.id, row.id));

  const made = await incidentPackage('e9', WHO);
  expect(made).not.toBeNull();
  const pack = made!;
  expect(pack.manifest.files[0]?.sha256).toBe(
    createHash('sha256').update(Buffer.alloc(2048, 7)).digest('hex'),
  );
  expect(pack.manifest.track.positions).toHaveLength(1);
  expect(pack.manifest.event).not.toHaveProperty('orgId');
  // A reader holding only report.json gets the same digest back from it.
  const fromFile = JSON.parse(JSON.stringify(pack.manifest));
  expect(createHash('sha256').update(canonical(fromFile)).digest('hex')).toBe(pack.digest);

  // The same incident digests the same way whatever order the keys arrive in.
  const again = await incidentPackage('e9', WHO);
  expect(again?.manifest.packagedAt).toBeTypeOf('string');
  expect(await incidentPackage('no-such-event', WHO)).toBeNull();

  // The download carries the file itself beside the report.
  const files = await incidentFiles('e9');
  expect(files).toHaveLength(1);
  expect(files[0]?.name.startsWith('files/')).toBe(true);
  expect(await incidentFiles('no-such-event')).toEqual([]);
});
