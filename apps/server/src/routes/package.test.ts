// A story downloads as one zip: its files under camera-and-time names, and the index beside them.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const store = mkdtempSync(join(tmpdir(), 'fleetsight-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { db } = await import('../db/client.js');
const { media, sdRequest, user, vehicle } = await import('../db/schema.js');
const { clips } = await import('./media.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const viewer: User = { ...owner, id: 'u2', email: 'v@example.com', role: 'viewer' };
await db.insert(user).values([owner, viewer]);
await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van Alpha' });

const START = Date.UTC(2026, 11, 3, 9, 30, 0);
for (const [id, ch] of [
  ['a', 1],
  ['b', 2],
] as const) {
  writeFileSync(join(store, `${id}.mp4`), `video ${id}`);
  await db.insert(media).values({
    id,
    key: id,
    ident: 'cam-1',
    vehicleId: 'veh1',
    kind: 'clip',
    source: 'sd',
    channel: ch,
    startedAt: new Date(START),
    durationMs: 20_000,
    sizeBytes: 7,
    status: 'ready',
    storageKey: `${id}.mp4`,
    contentType: 'video/mp4',
    fileName: `${id}.mp4`,
  });
}
await db.insert(sdRequest).values({
  id: 'p1',
  vehicleId: 'veh1',
  channels: [1, 2],
  from: new Date(START),
  to: new Date(START + 60_000),
  mediaIds: ['a', 'b'],
  status: 'done',
});

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', who);
    await next();
  });
  app.route('/', clips);
  return app;
}

it('hands over every file of the story with its index, to those who may download', async () => {
  expect((await appFor(viewer).request('/a/package')).status).toBe(403);
  expect((await appFor(owner).request('/nope/package')).status).toBe(404);

  const res = await appFor(owner).request('/b/package');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/zip');
  const dir = mkdtempSync(join(tmpdir(), 'pkg-'));
  writeFileSync(join(dir, 'p.zip'), Buffer.from(await res.arrayBuffer()));
  try {
    execFileSync('unzip', ['-q', 'p.zip'], { cwd: dir });
  } catch {
    return; // no unzip here
  }
  expect(res.headers.get('content-disposition')).toContain('Van-Alpha_20261203_093000-093020Z.zip');
  expect(
    readFileSync(join(dir, 'Van-Alpha_20261203_093000-093020Z_ch2-Channel-2.mp4'), 'utf8'),
  ).toBe('video b');
  const csv = readFileSync(join(dir, 'index.csv'), 'utf8').split('\n');
  expect(csv).toHaveLength(4);
  expect(csv[1]).toMatch(/^Van-Alpha_20261203_093000-093020Z_ch1-Channel-1\.mp4,Channel 1,/);
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  expect(index.unit).toBe('Van Alpha');
  expect(index.files[0]).toMatchObject({ channel: 1, durationS: 20, quality: 'sd' });
});
