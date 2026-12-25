import type { IngestBatch, IngestPosition } from '@routly/contract';
import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { calcState, media, sdRequest, telemetry, vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { DAY_MS } = await import('../../config/time.js');
const { ingestBatch, apply } = await import('./index.js');
const { toUtc } = await import('../core/index.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { organization } = await import('../../db/schema.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const at = (minute: number) => new Date(START + minute * MIN).toISOString();

await db.insert(vehicle).values([
  { id: 'veh-c1', ident: 'cam-c1', name: 'C1' },
  { id: 'veh-c2', ident: 'cam-c2', name: 'C2' },
  { id: 'veh-c3', ident: 'cam-c3', name: 'C3' },
  { id: 'veh-c4', ident: 'cam-c4', name: 'C4' },
  { id: 'veh-c7', ident: 'cam-c7', name: 'C7' },
]);

const fix = (
  ident: string,
  minute: number,
  patch: Partial<IngestPosition> = {},
): IngestPosition => ({
  ident,
  timestamp: at(minute),
  receivedAt: at(minute),
  'position.latitude': 57.7 + minute / 1000,
  'position.longitude': 11.9,
  'position.speed': 30,
  'position.direction': 90,
  'position.altitude': 20,
  ...patch,
  params: { 'position.valid': true, 'engine.ignition.status': true, ...patch.params },
});
const batch = (part: Partial<IngestBatch>): IngestBatch => ({
  gateway: 't',
  sentAt: new Date().toISOString(),
  ...part,
});
const unit = async (ident: string) =>
  (
    await db.select().from(vehicle).where(eq(vehicle.ident, ident))
  )[0] as typeof vehicle.$inferSelect;
const file = (key: string, requestId?: string) => ({
  key,
  ident: 'cam-c1',
  kind: 'clip',
  startedAt: '2026-05-04T10:00:00.000Z',
  durationMs: 1000,
  sizeBytes: 1,
  status: 'ready',
  storageKey: `${key}.mp4`,
  contentType: 'video/mp4',
  fileName: `${key}.mp4`,
  ...(requestId ? { requestId, utc: false } : {}),
});

it('stores each split pull at its own footage moment', async () => {
  const requestId = 'pull-split-clock';
  await db.insert(sdRequest).values({
    id: requestId,
    vehicleId: 'veh-c1',
    channels: [1],
    from: new Date(at(0)),
    to: new Date(at(10)),
    mediaIds: [],
    status: 'running',
    sentAt: new Date(at(0)),
  });
  // The request was dispatched at camera time, two hours ahead of UTC. Continuations
  // retain that raw origin in StartedAt and their own camera timestamp in FilmedAt.
  const normalized = await toUtc(
    batch({
      media: [
        {
          ...file('pull-part-2', requestId),
          filmedAt: '2026-05-04T10:00:05.000Z',
        },
      ],
    }),
  );
  expect(normalized.media?.map((row) => row.startedAt)).toEqual([
    new Date(Date.parse(at(0)) + 5_000).toISOString(),
  ]);
  for (const [part, delta] of [
    ['pull-part-1', 0],
    ['pull-part-2', 5_000],
  ] as const) {
    await ingestBatch(
      batch({
        media: [
          {
            ...file(part, requestId),
            filmedAt: new Date(Date.parse('2026-05-04T10:00:00.000Z') + delta).toISOString(),
          },
        ],
      }),
    );
  }
  const rows = await db
    .select()
    .from(media)
    .where(inArray(media.key, ['pull-part-1', 'pull-part-2']));
  expect(rows.map((row) => row.startedAt.toISOString()).sort()).toEqual([
    at(0),
    new Date(Date.parse(at(0)) + 5_000).toISOString(),
  ]);
});
const fixesOf = async (ident: string) =>
  (await db.select().from(telemetry).where(eq(telemetry.ident, ident))).sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  );

it('drops the rows that are wrong one at a time and stores the rest', async () => {
  const bad = [
    fix('cam-c1', 1, { timestamp: 'yesterday' }),
    fix('cam-c1', 2, { 'position.direction': 90.5 }),
    fix('cam-c1', 3, { 'position.altitude': 1e12 }),
    { ...fix('cam-c1', 4), receivedAt: undefined } as unknown as IngestPosition,
    fix('cam-c1', 5, { timestamp: '2026-02-30T10:00:00Z' }),
  ];
  const done = await ingestBatch(
    batch({ positions: [fix('cam-c1', 0), ...bad, fix('cam-c1', 6)] }),
  );
  expect(done.positions).toBe(2);
  expect((await fixesOf('cam-c1')).map((r) => r.at.toISOString())).toEqual([at(0), at(6)]);
});

it('keeps a row that carries a field this server does not know', async () => {
  const known = { ...fix('cam-c1', 20), futureField: 1 } as IngestPosition;
  const done = await ingestBatch(batch({ positions: [known] }));
  expect(done.positions).toBe(1);
});

it('marks a fix outside the globe or with a negative speed invalid', async () => {
  await ingestBatch(
    batch({
      positions: [
        fix('cam-c2', 0, { 'position.latitude': 91 }),
        fix('cam-c2', 1, { 'position.longitude': -181 }),
        fix('cam-c2', 2, { 'position.speed': -3 }),
        fix('cam-c2', 3),
      ],
    }),
  );
  expect((await fixesOf('cam-c2')).map((r) => r.valid)).toEqual([false, false, false, true]);
  expect((await unit('cam-c2')).lat).toBeCloseTo(57.703);
});

it('does not move a unit back when an older batch arrives after a newer one', async () => {
  await ingestBatch(batch({ positions: [fix('cam-c3', 30)] }));
  const seen = (await unit('cam-c3')).lastSeenAt;
  await db.update(vehicle).set({ connected: false }).where(eq(vehicle.ident, 'cam-c3'));
  const late = fix('cam-c3', 10);
  await apply(batch({ positions: [late] }));
  const after = await unit('cam-c3');
  expect(after.lastSeenAt?.toISOString()).toBe(seen?.toISOString());
  expect(after.connected).toBe(false);
});

it('ignores a health notice older than the last thing heard from the unit', async () => {
  await apply(batch({ positions: [fix('cam-c4', 30)] }));
  await apply(batch({ health: [{ ident: 'cam-c4', at: at(10), online: false }] }));
  expect((await unit('cam-c4')).connected).toBe(true);

  await apply(batch({ health: [{ ident: 'cam-c4', at: at(40), online: false }] }));
  const gone = await unit('cam-c4');
  expect(gone.connected).toBe(false);
  expect(gone.lastSeenAt?.toISOString()).toBe(at(30));

  await apply(
    batch({
      health: [
        { ident: 'cam-c4', at: at(50), online: true },
        { ident: 'cam-c4', at: at(45), online: false },
      ],
    }),
  );
  expect((await unit('cam-c4')).connected).toBe(true);
});

it('keeps a newer offline notice over an older online one delivered after it', async () => {
  await apply(batch({ positions: [fix('cam-c7', 10)] }));
  await apply(batch({ health: [{ ident: 'cam-c7', at: at(40), online: false, sd: 'missing' }] }));
  await apply(batch({ health: [{ ident: 'cam-c7', at: at(20), online: true, sd: 'ok' }] }));
  const after = await unit('cam-c7');
  expect(after.connected).toBe(false);
  expect(after.cameraSd).toBe('missing');
});

it('does not let a camera clock years ahead freeze its health', async () => {
  const ahead = new Date(Date.now() + 365 * 24 * 3600_000).toISOString();
  await apply(batch({ health: [{ ident: 'cam-c7', at: ahead, online: false }] }));
  await apply(batch({ health: [{ ident: 'cam-c7', at: new Date().toISOString(), online: true }] }));
  expect((await unit('cam-c7')).connected).toBe(true);
});

it('drops a malformed health row instead of rejecting the whole mixed batch', async () => {
  await db.insert(vehicle).values([
    { id: 'veh-health-bad', ident: 'cam-health-bad', name: 'Bad clock', connected: true },
    { id: 'veh-health-good', ident: 'cam-health-good', name: 'Good clock' },
  ]);
  await ingestBatch(
    batch({
      health: [
        { ident: 'cam-health-bad', at: at(10), online: false, lastActiveAt: 'not-a-time' },
        { ident: 'cam-health-good', at: at(10), online: true },
      ],
    }),
  );
  expect((await unit('cam-health-bad')).connected).toBe(true);
  expect((await unit('cam-health-good')).connected).toBe(true);
});

it('drops malformed upload verdicts without losing the rest of a mixed batch', async () => {
  const ids = ['pull-upload-good', 'pull-upload-time', 'pull-upload-fraction', 'pull-upload-int'];
  await db.insert(sdRequest).values(
    ids.map((id) => ({
      id,
      vehicleId: 'veh-c1',
      channels: [1],
      from: new Date(at(0)),
      to: new Date(at(10)),
      mediaIds: [],
      status: 'running' as const,
      sentAt: new Date(at(0)),
    })),
  );
  await ingestBatch(
    batch({
      uploads: [
        { requestId: ids[0] ?? '', at: at(10), result: 0 },
        { requestId: ids[1] ?? '', at: 'not-a-time', result: 1 },
        { requestId: ids[2] ?? '', at: at(10), result: 1.5 },
        { requestId: ids[3] ?? '', at: at(10), result: 999 },
      ],
    }),
  );
  const pulls = await db.select().from(sdRequest).where(inArray(sdRequest.id, ids));
  expect(Object.fromEntries(pulls.map((pull) => [pull.id, pull.status]))).toEqual({
    'pull-upload-good': 'running',
    'pull-upload-time': 'running',
    'pull-upload-fraction': 'running',
    'pull-upload-int': 'failed',
  });
});

it('keeps the newest traffic time a notice or a position carries, never one ahead of ours', async () => {
  await db.insert(vehicle).values({ id: 'veh-c8', ident: 'cam-c8', name: 'C8' });
  await apply(
    batch({ health: [{ ident: 'cam-c8', at: at(10), online: false, lastActiveAt: at(8) }] }),
  );
  expect((await unit('cam-c8')).lastActiveAt?.toISOString()).toBe(at(8));
  await apply(batch({ health: [{ ident: 'cam-c8', at: at(12), online: true }] }));
  expect((await unit('cam-c8')).lastActiveAt?.toISOString()).toBe(at(12));
  await apply(batch({ health: [{ ident: 'cam-c8', at: at(14), lastActiveAt: at(9) }] }));
  expect((await unit('cam-c8')).lastActiveAt?.toISOString()).toBe(at(14));

  await apply(batch({ positions: [fix('cam-c8', 16)] }));
  expect((await unit('cam-c8')).lastActiveAt?.toISOString()).toBe(at(16));

  const ahead = new Date(Date.now() + 3600_000).toISOString();
  const before = Date.now();
  await apply(
    batch({ health: [{ ident: 'cam-c8', at: at(20), online: false, lastActiveAt: ahead }] }),
  );
  const clamped = (await unit('cam-c8')).lastActiveAt?.getTime() ?? 0;
  expect(clamped).toBeGreaterThanOrEqual(before);
  expect(clamped).toBeLessThanOrEqual(Date.now());
});

it('dates a clip from when it arrived when the camera clock is far off', async () => {
  const clip = (key: string, startedAt: string) => ({
    key,
    ident: 'cam-c1',
    kind: 'event',
    startedAt,
    durationMs: 1000,
    sizeBytes: 10,
    status: 'ready',
    storageKey: key,
    contentType: 'video/mp4',
    fileName: `${key}.mp4`,
  });
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  await apply(
    batch({
      media: [
        clip('old', '1970-01-01T00:00:00Z'),
        clip('future', '2090-01-01T00:00:00Z'),
        clip('fine', hourAgo),
      ],
    }),
  );
  const rows = new Map((await db.select().from(media)).map((r) => [r.key, r]));
  const days = (await (await import('../settings/index.js')).readSettings()).retentionDays;
  const arrived = Date.now() + days * DAY_MS;
  expect(Math.abs((rows.get('old')?.expiresAt?.getTime() ?? 0) - arrived)).toBeLessThan(60_000);
  expect(Math.abs((rows.get('future')?.expiresAt?.getTime() ?? 0) - arrived)).toBeLessThan(60_000);
  expect(rows.get('fine')?.expiresAt?.getTime()).toBe(Date.parse(hourAgo) + days * DAY_MS);
  expect(limits.retention.batch).toBeGreaterThan(0);
});

it('keeps a catch-up taken before a clock change on the offset it was taken under', async () => {
  await db.insert(vehicle).values({ id: 'veh-c6', ident: 'cam-c6', name: 'C6' });
  const HOUR = 3_600_000;
  await db
    .insert(calcState)
    .values({ deviceKey: 'veh-c6', name: 'clock', state: { offsetMs: HOUR } });
  const received = Date.UTC(2026, 9, 25, 12, 0, 0);
  const stored = fix('cam-c6', 0, {
    timestamp: new Date(received - 5 * 3 * HOUR + HOUR).toISOString(),
    kind: 'stored',
  });
  const live = fix('cam-c6', 1, {
    timestamp: new Date(received + 2 * HOUR).toISOString(),
    receivedAt: new Date(received).toISOString(),
    kind: 'live',
  });
  const out = await toUtc(batch({ positions: [stored, live] }));
  expect(Date.parse(out.positions?.[0]?.timestamp ?? '')).toBe(Date.parse(stored.timestamp) - HOUR);
  expect(Date.parse(out.positions?.[1]?.timestamp ?? '')).toBe(received);
});

it('keeps no clip the camera did not finish sending, so its resend still lands', async () => {
  const clip = (status: string) => ({
    key: 'cam-c1:half.mp4',
    ident: 'cam-c1',
    kind: 'event',
    startedAt: new Date().toISOString(),
    durationMs: 1000,
    sizeBytes: status === 'failed' ? 4 : 10,
    status,
    storageKey: 'half',
    contentType: 'video/mp4',
    fileName: 'half.mp4',
  });
  await apply(batch({ media: [clip('failed')] }));
  expect(await db.select().from(media).where(eq(media.key, 'cam-c1:half.mp4'))).toHaveLength(0);
  await apply(batch({ media: [clip('ready')] }));
  const [kept] = await db.select().from(media).where(eq(media.key, 'cam-c1:half.mp4'));
  expect(kept?.sizeBytes).toBe(10);
});

it('keeps a message another organisation holds under the same ident and moment', async () => {
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing(),
  );
  const moment = new Date(at(40));
  await withOrg('other', () => db.insert(telemetry).values({ ident: 'cam-c7', at: moment }));
  await apply(batch({ positions: [fix('cam-c7', 40)] }));
  const mine = await db.select().from(telemetry).where(eq(telemetry.ident, 'cam-c7'));
  expect(mine.filter((m) => m.at.getTime() === moment.getTime())).toHaveLength(1);
});
