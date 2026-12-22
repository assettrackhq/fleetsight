// The media routes over S3 storage on a local fake bucket: a seekable clip plays, storage failures
// are request errors rather than missing files, and retention leaves a clip it could not delete.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import type { User } from '../db/schema.js';

interface FakeS3 {
  url: string;
  objects: Map<string, Buffer>;
  mode: 'ok' | 'down' | 'deleteDown';
  failGet: Set<string>;
  slowGet: Map<string, number>;
  close: () => Promise<void>;
}

async function fakeS3(): Promise<FakeS3> {
  const objects = new Map<string, Buffer>();
  const state: FakeS3 = {
    url: '',
    objects,
    mode: 'ok',
    failGet: new Set(),
    slowGet: new Map(),
    close: async () => {},
  };
  const sockets = new Set<import('node:net').Socket>();
  const xml = (code: string) => `<Error><Code>${code}</Code><Message>failed</Message></Error>`;
  const server: Server = createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(Buffer.from(part as Uint8Array));
    const body = Buffer.concat(parts);
    if (!String(req.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256 ')) {
      res.writeHead(403);
      res.end(xml('AccessDenied'));
      return;
    }
    if (state.mode === 'down' || (state.mode === 'deleteDown' && method === 'DELETE')) {
      res.writeHead(500, { 'content-type': 'application/xml' });
      res.end(xml('InternalError'));
      return;
    }
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const prefix = '/clips/';
    if (!url.pathname.startsWith(prefix)) {
      res.writeHead(404);
      res.end(xml('NoSuchBucket'));
      return;
    }
    const key = decodeURIComponent(url.pathname.slice(prefix.length));
    if (method === 'GET' && state.failGet.has(key)) {
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.end(xml('AccessDenied'));
      return;
    }
    if (method === 'PUT') {
      objects.set(key, body);
      res.writeHead(200);
      res.end();
      return;
    }
    if (method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }
    const object = objects.get(key);
    if (!object) {
      res.writeHead(404, { 'content-type': 'application/xml' });
      res.end(xml('NoSuchKey'));
      return;
    }
    if (method === 'HEAD') {
      res.writeHead(200, { 'content-length': String(object.length) });
      res.end();
      return;
    }
    if (method === 'GET') {
      const range = req.headers.range;
      if (range) {
        const match = /^bytes=(\d+)-(\d+)$/.exec(String(range));
        if (match) {
          const start = Number(match[1]);
          const end = Math.min(Number(match[2]), object.length - 1);
          res.writeHead(206, {
            'content-length': String(end - start + 1),
            'content-range': `bytes ${start}-${end}/${object.length}`,
          });
          res.end(object.subarray(start, end + 1));
          return;
        }
      }
      res.writeHead(200, { 'content-length': String(object.length) });
      const delay = state.slowGet.get(key);
      if (delay !== undefined) {
        res.write(object.subarray(0, 1));
        setTimeout(() => res.end(object.subarray(1)), delay).unref();
        return;
      }
      res.end(object);
      return;
    }
    res.writeHead(405);
    res.end();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  state.url = `http://127.0.0.1:${port}`;
  state.close = async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => server.close(() => done()));
  };
  return state;
}

const server = await fakeS3();
const ports = await import('../ports/index.js');
const { s3Media } = await import('../ports/s3.js');
const mediaStore = s3Media({
  endpoint: server.url,
  bucket: 'clips',
  region: 'eu-central-1',
  key: 'AKIAIOSFODNN7EXAMPLE',
  secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  backoffMs: 1,
});
ports.install({ ...ports.deps(), media: mediaStore });

const { db } = await import('../db/client.js');
const { media, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { expireClips } = await import('../domain/media/index.js');

const PASSWORD = 'a password long enough';
const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: await hashPassword(PASSWORD),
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
await db.insert(user).values(owner);
await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van Alpha' });

const START = new Date('2026-12-03T09:30:00.000Z');
const CLIP_BYTES = Buffer.from('0123456789');
await mediaStore.write('clip-1.mp4', CLIP_BYTES);
await db.insert(media).values({
  id: 'clip-1',
  key: 'clip-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  kind: 'clip',
  source: 'event',
  channel: 1,
  startedAt: START,
  durationMs: 10_000,
  sizeBytes: CLIP_BYTES.length,
  status: 'ready',
  storageKey: 'clip-1.mp4',
  contentType: 'video/mp4',
  fileName: 'clip-1.mp4',
});

const app = buildApp(ports.deps());
const signed = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: owner.email, password: PASSWORD }),
});
const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;

it('plays a clip with Range and hands over the right bytes', async () => {
  const res = await app.request('/v1/media/clip-1/file', {
    headers: { cookie, range: 'bytes=2-5' },
  });
  expect(res.status).toBe(206);
  expect(res.headers.get('content-range')).toBe('bytes 2-5/10');
  expect(res.headers.get('content-length')).toBe('4');
  expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from('2345'));
});

it('answers 5xx when storage is down and leaves the row ready', async () => {
  server.mode = 'down';
  try {
    const res = await app.request('/v1/media/clip-1/file', {
      headers: { cookie, range: 'bytes=0-1' },
    });
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.status).toBeLessThan(600);
  } finally {
    server.mode = 'ok';
  }
  const row = (await db.select().from(media).where(eq(media.id, 'clip-1')))[0];
  expect(row?.status).toBe('ready');
});

it('leaves an expired clip ready when its delete fails', async () => {
  await db.insert(media).values({
    id: 'expired-1',
    key: 'expired-1',
    ident: 'cam-1',
    vehicleId: 'veh-1',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: START,
    durationMs: 10_000,
    sizeBytes: 3,
    status: 'ready',
    storageKey: 'expired-1.mp4',
    contentType: 'video/mp4',
    fileName: 'expired-1.mp4',
    expiresAt: new Date(Date.now() - 60_000),
  });
  server.mode = 'deleteDown';
  try {
    expect(await expireClips(new Date())).toBe(0);
  } finally {
    server.mode = 'ok';
  }
  const row = (await db.select().from(media).where(eq(media.id, 'expired-1')))[0];
  expect(row?.status).toBe('ready');
});

it('ends a story package response when a clip fails, with no uncaught error, and still serves the next request', async () => {
  const keys = ['story-1.mp4', 'story-2.mp4', 'story-3.mp4'];
  for (const [index, key] of keys.entries()) {
    await mediaStore.write(key, Buffer.from(`clip ${index + 1}`));
    await db.insert(media).values({
      id: `story-${index + 1}`,
      key: `story-${index + 1}`,
      ident: 'cam-1',
      vehicleId: 'veh-1',
      kind: 'clip',
      source: 'event',
      channel: index + 1,
      startedAt: new Date(START.getTime() + index * 20_000),
      durationMs: 10_000,
      sizeBytes: 6,
      status: 'ready',
      storageKey: key,
      contentType: 'video/mp4',
      fileName: key,
      storyKey: 'story',
    });
  }
  server.failGet.add('story-2.mp4');
  server.slowGet.set('story-1.mp4', 50);
  const uncaught: unknown[] = [];
  const listener = (err: unknown) => {
    uncaught.push(err);
  };
  process.on('uncaughtException', listener);
  let httpServer: ReturnType<typeof serve> | undefined;
  try {
    const port = await new Promise<number>((ready) => {
      httpServer = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) =>
        ready(info.port),
      );
    });
    const broken = await fetch(`http://127.0.0.1:${port}/v1/media/story-1/package`, {
      headers: { cookie },
    });
    expect(broken.status).toBe(200);
    await expect(broken.arrayBuffer()).rejects.toThrow();
    await new Promise((done) => setTimeout(done, 20));
    expect(uncaught).toEqual([]);

    server.failGet.clear();
    server.slowGet.clear();
    const next = await fetch(`http://127.0.0.1:${port}/v1/media/clip-1/file`, {
      headers: { cookie, range: 'bytes=0-1' },
    });
    expect(next.status).toBe(206);
    expect(Buffer.from(await next.arrayBuffer())).toEqual(Buffer.from('01'));
  } finally {
    process.off('uncaughtException', listener);
    if (httpServer) await new Promise<void>((done) => httpServer!.close(() => done()));
  }
});

afterAll(async () => {
  await server.close();
});
