// The live files a signed-in viewer is handed: the fMP4 the gateway cuts today, the
// older MPEG-TS, and nothing that is not one of them.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const folder = mkdtempSync(join(tmpdir(), 'routly-'));
process.env.FS_LIVE_DIR = join(folder, 'live');

const { db } = await import('../db/client.js');
const { vehicle } = await import('../db/schema.js');
const { live } = await import('./live.js');
const { Hono } = await import('hono');

const viewer: User = {
  id: 'u1',
  email: 'viewer@example.com',
  name: 'Viewer',
  role: 'viewer',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', viewer);
  await next();
});
app.route('/', live);

it('serves the fMP4 playlist, init segment and media segments with their own types', async () => {
  await db.insert(vehicle).values({ id: 'v1', name: 'Van 1', ident: '2081107352' });
  const dir = join(folder, 'live', '2081107352', '1');
  mkdirSync(dir, { recursive: true });
  for (const file of ['index.m3u8', 'init.mp4', 'seg-00001.m4s', 'old.ts']) {
    writeFileSync(join(dir, file), 'x');
  }

  const typeOf = async (file: string) => {
    const res = await app.request(`/v1/1/${file}`);
    return `${res.status} ${res.headers.get('content-type')}`;
  };
  expect(await typeOf('index.m3u8')).toBe('200 application/vnd.apple.mpegurl');
  expect(await typeOf('init.mp4')).toBe('200 video/mp4');
  expect(await typeOf('seg-00001.m4s')).toBe('200 video/iso.segment');
  expect(await typeOf('old.ts')).toBe('200 video/mp2t');

  // Names are reused when a stream restarts, so no file may be cached.
  for (const file of ['index.m3u8', 'init.mp4', 'seg-00001.m4s']) {
    const res = await app.request(`/v1/1/${file}`);
    expect(res.headers.get('cache-control')).toBe('no-store');
  }

  expect((await app.request('/v1/1/notes.txt')).status).toBe(400);
  expect((await app.request('/v1/1/seg-00099.m4s')).status).toBe(404);
});

it('refuses to serve a channel switched off on the unit', async () => {
  await db.insert(vehicle).values({
    id: 'v2',
    name: 'Van 2',
    ident: 'private-cam',
    channels: [
      { name: 'Road', on: true },
      { name: 'Cabin', on: false },
    ],
  });
  const dir = join(folder, 'live', 'private-cam', '2');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.m3u8'), 'x');

  expect((await app.request('/v2/2/index.m3u8')).status).toBe(403);
});

it('answers 404 for a unit with no camera', async () => {
  await db.insert(vehicle).values({
    id: 'v3',
    name: 'Van 3',
    ident: 'no-camera',
    cameraChannels: null,
  });
  const dir = join(folder, 'live', 'no-camera', '1');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.m3u8'), 'x');

  expect((await app.request('/v3/1/index.m3u8')).status).toBe(404);
});
