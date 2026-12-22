// HEAD on a clip, a share link or a package must answer the GET headers without opening a file
// or sending a GET to storage, and must not leave a body stream open behind the response.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { afterAll, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

interface FakeS3 {
  url: string;
  objects: Map<string, Buffer>;
  getRequests: number;
  activeGet: number;
  close: () => Promise<void>;
}

async function fakeS3(): Promise<FakeS3> {
  const objects = new Map<string, Buffer>();
  const sockets = new Set<import('node:net').Socket>();
  const state: FakeS3 = {
    url: '',
    objects,
    getRequests: 0,
    activeGet: 0,
    close: async () => {},
  };
  const server: Server = createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(Buffer.from(part as Uint8Array));
    const body = Buffer.concat(parts);
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const key = decodeURIComponent(url.pathname.replace(/^\/clips\//, ''));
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
    if (method === 'HEAD') {
      if (!object) res.writeHead(404);
      else res.writeHead(200, { 'content-length': String(object.length) });
      res.end();
      return;
    }
    if (method === 'GET') {
      state.getRequests += 1;
      state.activeGet += 1;
      res.on('close', () => {
        state.activeGet -= 1;
      });
      if (!object) {
        res.writeHead(404, { 'content-type': 'application/xml' });
        res.end('<Error><Code>NoSuchKey</Code></Error>');
        return;
      }
      const match = /^bytes=(\d+)-(\d+)$/.exec(String(req.headers.range ?? ''));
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
      res.writeHead(200, { 'content-length': String(object.length) });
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
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
const { event, media, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const owner: User = {
  id: 'u-head',
  email: 'head@example.com',
  name: 'Head Owner',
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
await db.insert(vehicle).values({ id: 'veh-head', ident: 'cam-head', name: 'Van Head' });
const START = new Date('2026-12-03T09:30:00.000Z');
const bytesOf = (key: string, body: string) => mediaStore.write(key, Buffer.from(body));
await Promise.all([
  bytesOf('clip-1.mp4', '0123456789'),
  bytesOf('clip-share.mp4', 'shared bytes'),
  bytesOf('story-a.mp4', 'story A'),
  bytesOf('story-b.mp4', 'story B'),
  bytesOf('event-clip.mp4', 'event clip'),
]);
await db.insert(event).values({
  id: 'ev-head',
  key: 'ev-head',
  ident: 'cam-head',
  vehicleId: 'veh-head',
  type: 'harsh_brake',
  occurredAt: START,
  receivedAt: START,
});
await db.insert(media).values([
  {
    id: 'clip-1',
    key: 'clip-1',
    ident: 'cam-head',
    vehicleId: 'veh-head',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: START,
    durationMs: 10_000,
    sizeBytes: 10,
    status: 'ready',
    storageKey: 'clip-1.mp4',
    contentType: 'video/mp4',
    fileName: 'clip-1.mp4',
    storyKey: 'clip-1',
  },
  {
    id: 'clip-share',
    key: 'clip-share',
    ident: 'cam-head',
    vehicleId: 'veh-head',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: START,
    durationMs: 10_000,
    sizeBytes: 12,
    status: 'ready',
    storageKey: 'clip-share.mp4',
    contentType: 'video/mp4',
    fileName: 'clip-share.mp4',
    storyKey: 'clip-share',
  },
  {
    id: 'story-a',
    key: 'story-a',
    ident: 'cam-head',
    vehicleId: 'veh-head',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: START,
    durationMs: 10_000,
    sizeBytes: 7,
    status: 'ready',
    storageKey: 'story-a.mp4',
    contentType: 'video/mp4',
    fileName: 'story-a.mp4',
    storyKey: 'story',
  },
  {
    id: 'story-b',
    key: 'story-b',
    ident: 'cam-head',
    vehicleId: 'veh-head',
    kind: 'clip',
    source: 'event',
    channel: 2,
    startedAt: new Date(START.getTime() + 20_000),
    durationMs: 10_000,
    sizeBytes: 7,
    status: 'ready',
    storageKey: 'story-b.mp4',
    contentType: 'video/mp4',
    fileName: 'story-b.mp4',
    storyKey: 'story',
  },
  {
    id: 'event-clip',
    key: 'event-clip',
    ident: 'cam-head',
    vehicleId: 'veh-head',
    eventId: 'ev-head',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: START,
    durationMs: 10_000,
    sizeBytes: 10,
    status: 'ready',
    storageKey: 'event-clip.mp4',
    contentType: 'video/mp4',
    fileName: 'event-clip.mp4',
    storyKey: 'event-clip',
  },
]);

const app = buildApp(ports.deps());
const signed = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: owner.email, password: PASSWORD }),
});
const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;

it('answers HEAD on a clip, a share link and packages without opening a stream', async () => {
  const shared = await app.request('/v1/media/clip-share/share', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ days: 7 }),
  });
  expect(shared.status).toBe(201);
  const link = (await shared.json()) as { token: string; password: string };
  const opened = await app.request(`/v1/share/${link.token}/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: link.password }),
  });
  expect(opened.status).toBe(200);
  const { fileUrl } = (await opened.json()) as { fileUrl: string };

  let httpServer: ReturnType<typeof serve> | undefined;
  try {
    const port = await new Promise<number>((ready) => {
      httpServer = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) =>
        ready(info.port),
      );
    });
    const base = `http://127.0.0.1:${port}`;
    const keys = [
      'content-type',
      'content-disposition',
      'content-length',
      'content-range',
      'accept-ranges',
      'cache-control',
      'x-content-type-options',
      'content-security-policy',
    ];
    const snapshot = (res: Response) =>
      Object.fromEntries(keys.map((key) => [key, res.headers.get(key)]));
    const cases = [
      { path: '/v1/media/clip-1/file', headers: { cookie } },
      { path: '/v1/media/clip-1/file', headers: { cookie, range: 'bytes=2-5' } },
      { path: fileUrl, headers: {} },
      { path: '/v1/media/story-a/package', headers: { cookie } },
      { path: '/v1/events/ev-head/package', headers: { cookie } },
    ];
    const expected: { status: number; headers: Record<string, string | null> }[] = [];
    for (const one of cases) {
      const res = await fetch(`${base}${one.path}`, { headers: one.headers });
      expected.push({ status: res.status, headers: snapshot(res) });
      await res.arrayBuffer();
    }
    for (let i = 0; i < 50 && server.activeGet > 0; i += 1) {
      await new Promise((done) => setTimeout(done, 10));
    }
    const getsBefore = server.getRequests;
    const open = vi.spyOn(ports.media(), 'open');
    try {
      for (const [index, one] of cases.entries()) {
        const res = await fetch(`${base}${one.path}`, { method: 'HEAD', headers: one.headers });
        expect(res.status).toBe(expected[index]?.status);
        expect(snapshot(res)).toEqual(expected[index]?.headers);
      }
      await new Promise((done) => setTimeout(done, 50));
      expect(server.getRequests).toBe(getsBefore);
      expect(open).not.toHaveBeenCalled();
      expect(server.activeGet).toBe(0);
    } finally {
      open.mockRestore();
    }
  } finally {
    if (httpServer) await new Promise<void>((done) => httpServer!.close(() => done()));
  }
});

afterAll(async () => {
  await server.close();
});
