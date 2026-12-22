// The S3 media store against a fake bucket on a local HTTP server: signatures, bytes, ranges,
// refusals, retries, aborts and the errors a caller gets when storage is away.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { diskMedia } from './disk.js';
import type { Media } from './index.js';
import { openDeps } from './open.js';
import { s3Media, signS3 } from './s3.js';

const BUCKET = 'clips';
const KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const REGION = 'eu-central-1';
const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

interface Failure {
  status: number;
  code?: string;
  message?: string;
  html?: string;
  stall?: boolean;
}

interface FakeS3 {
  url: string;
  objects: Map<string, Buffer>;
  calls: {
    method: string;
    key: string;
    path: string;
    range: string | null;
    acceptEncoding: string | null;
  }[];
  aborts: string[];
  fail: (call: { method: string; key: string; n: number }) => Failure | null;
  serve200ForRange: Set<string>;
  stall: Set<string>;
  breakBody: Set<string>;
  slowPut: Map<string, number>;
  slowHead: Map<string, number>;
  redirects: Map<string, string>;
  close: () => Promise<void>;
}

async function fakeS3(): Promise<FakeS3> {
  const objects = new Map<string, Buffer>();
  const calls: FakeS3['calls'] = [];
  const aborts: string[] = [];
  const seen = new Map<string, number>();
  const sockets = new Set<import('node:net').Socket>();
  const state: FakeS3 = {
    url: '',
    objects,
    calls,
    aborts,
    fail: () => null,
    serve200ForRange: new Set(),
    stall: new Set(),
    breakBody: new Set(),
    slowPut: new Map(),
    slowHead: new Map(),
    redirects: new Map(),
    close: async () => {},
  };

  const xml = (code: string, message = '') =>
    `<Error><Code>${code}</Code><Message>${message}</Message></Error>`;

  const handle = async (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
  ) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const bodyParts: Buffer[] = [];
    for await (const part of req) bodyParts.push(Buffer.from(part as Uint8Array));
    const body = Buffer.concat(bodyParts);
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const prefix = `/${BUCKET}/`;
    if (!reqUrl.pathname.startsWith(prefix)) {
      res.writeHead(404);
      res.end(xml('NoSuchBucket'));
      return;
    }
    const key = decodeURIComponent(reqUrl.pathname.slice(prefix.length));
    const range = req.headers.range === undefined ? null : String(req.headers.range);
    const acceptEncoding =
      req.headers['accept-encoding'] === undefined ? null : String(req.headers['accept-encoding']);
    calls.push({ method, key, path: reqUrl.pathname, range, acceptEncoding });
    const callKey = `${method} ${key}`;
    const n = (seen.get(callKey) ?? 0) + 1;
    seen.set(callKey, n);

    res.on('close', () => {
      if (!res.writableEnded) aborts.push(key);
    });

    const auth = req.headers.authorization;
    const payloadHash = String(req.headers['x-amz-content-sha256'] ?? '');
    const amzDate = String(req.headers['x-amz-date'] ?? '');
    let expected = '';
    try {
      const at = new Date(
        `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`,
      );
      const signedHeaders: Record<string, string> = {};
      if (req.headers.range !== undefined) signedHeaders.range = String(req.headers.range);
      if (req.headers['content-type'] !== undefined)
        signedHeaders['content-type'] = String(req.headers['content-type']);
      expected =
        signS3(
          method,
          new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`),
          signedHeaders,
          payloadHash,
          REGION,
          KEY_ID,
          SECRET,
          at,
        ).authorization ?? '';
    } catch {
      expected = '';
    }
    if (!auth || auth !== expected) {
      res.writeHead(403, { 'content-type': 'application/xml' });
      res.end(xml('SignatureDoesNotMatch', 'the signature did not match'));
      return;
    }
    if (method === 'PUT' && createHash('sha256').update(body).digest('hex') !== payloadHash) {
      res.writeHead(400);
      res.end(xml('XAmzContentSHA256Mismatch'));
      return;
    }

    const failure = state.fail({ method, key, n });
    if (failure) {
      if (failure.html !== undefined) {
        res.writeHead(failure.status, { 'content-type': 'text/html' });
        res.end(failure.html);
        return;
      }
      if (failure.stall) {
        res.writeHead(failure.status, { 'content-type': 'application/xml' });
        res.write(xml(failure.code ?? 'InternalError', failure.message ?? ''));
        return;
      }
      res.writeHead(failure.status, {
        'content-type': 'application/xml',
        'x-amz-error-code': failure.code ?? 'InternalError',
      });
      res.end(xml(failure.code ?? 'InternalError', failure.message ?? ''));
      return;
    }

    const redirect = state.redirects.get(key);
    if (redirect) {
      res.writeHead(302, { location: redirect });
      res.end();
      return;
    }

    if (method === 'PUT') {
      const delay = state.slowPut.get(key);
      if (delay !== undefined) {
        await new Promise((done) => setTimeout(done, delay));
        if (res.destroyed) return;
      }
      objects.set(key, body);
      res.writeHead(200, { etag: '"one"' });
      res.end();
      return;
    }
    if (method === 'DELETE') {
      if (objects.delete(key)) {
        res.writeHead(204);
        res.end();
      } else {
        res.writeHead(404, { 'content-type': 'application/xml' });
        res.end(xml('NoSuchKey', 'not found'));
      }
      return;
    }
    if (method === 'HEAD') {
      const object = objects.get(key);
      if (!object) {
        res.writeHead(404);
        res.end();
        return;
      }
      const delay = state.slowHead.get(key);
      if (delay !== undefined) {
        await new Promise((done) => setTimeout(done, delay));
        if (res.destroyed) return;
      }
      res.writeHead(200, { 'content-length': String(object.length) });
      res.end();
      return;
    }
    if (method === 'GET') {
      const object = objects.get(key);
      if (!object) {
        res.writeHead(404, { 'content-type': 'application/xml' });
        res.end(xml('NoSuchKey', 'not found'));
        return;
      }
      if (state.breakBody.has(key)) {
        res.writeHead(200, { 'content-length': String(object.length) });
        res.write(object.subarray(0, Math.min(100, object.length)));
        setTimeout(() => res.socket?.destroy(), 20).unref();
        return;
      }
      if (state.stall.has(key)) {
        res.writeHead(200, { 'content-length': String(object.length) });
        res.write(object.subarray(0, 256 * 1024));
        return;
      }
      if (range && !state.serve200ForRange.has(key)) {
        const match = /^bytes=(\d+)-(\d+)$/.exec(range);
        if (!match) {
          res.writeHead(416);
          res.end();
          return;
        }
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
  };

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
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

async function withStore(run: (store: Media, server: FakeS3) => Promise<void>): Promise<void> {
  const server = await fakeS3();
  const media = s3Media({
    endpoint: server.url,
    bucket: BUCKET,
    region: REGION,
    key: KEY_ID,
    secret: SECRET,
    backoffMs: 1,
  });
  try {
    await run(media, server);
  } finally {
    await server.close();
  }
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error('condition was never met');
}

it('matches the published AWS Signature V4 GET Object signature with a Range', () => {
  const signed = signS3(
    'GET',
    new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
    { range: 'bytes=0-9' },
    EMPTY_SHA256,
    'us-east-1',
    KEY_ID,
    SECRET,
    new Date('2013-05-24T00:00:00Z'),
  );
  expect(signed.authorization).toBe(
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,' +
      'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,' +
      'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
  expect(signed['x-amz-date']).toBe('20130524T000000Z');
  expect(signed['x-amz-content-sha256']).toBe(EMPTY_SHA256);
});

it('writes, sizes, reads, opens whole and ranged, and removes twice', async () => {
  await withStore(async (media, server) => {
    const bytes = Buffer.from('0123456789');
    await media.write('clips/a.bin', bytes);
    expect(await media.size('clips/a.bin')).toBe(bytes.length);
    expect(await media.read('clips/a.bin')).toEqual(bytes);
    expect(await collect(media.open('clips/a.bin'))).toEqual(bytes);
    expect(await collect(media.open('clips/a.bin', { start: 2, end: 5 }))).toEqual(
      Buffer.from('2345'),
    );
    expect(server.calls.at(-1)?.range).toBe('bytes=2-5');
    expect(server.objects.get('clips/a.bin')).toEqual(bytes);

    await media.remove('clips/a.bin');
    expect(await media.size('clips/a.bin')).toBeNull();
    expect(await media.read('clips/a.bin')).toBeNull();
    await media.remove('clips/a.bin');
  });
});

it('encodes a key with a space, +, ü and % once, the same path the gateway writes', async () => {
  await withStore(async (media, server) => {
    const key = 'dir/a b+cü%.mp4';
    const bytes = Buffer.from('encoded');
    await media.write(key, bytes);
    expect(await media.read(key)).toEqual(bytes);
    expect(await media.size(key)).toBe(bytes.length);
    expect(server.calls.some((call) => call.path.includes('/dir/a%20b%2Bc%C3%BC%25.mp4'))).toBe(
      true,
    );
  });
});

it('refuses keys the disk store refuses and keys ending in a slash', async () => {
  await withStore(async (media, server) => {
    const bad = ['', '/etc/passwd', '.', './', '..', '../x', 'a/../../x', 'a/..', 'dir/'];
    expect(media.holds('a/../b')).toBe(true);
    for (const key of bad) {
      expect(media.holds(key), key).toBe(false);
      expect(await media.size(key), key).toBeNull();
      expect(await media.read(key), key).toBeNull();
      await expect(media.write(key, new Uint8Array([1])), key).rejects.toThrow(
        /refused storage key/,
      );
      expect(() => media.open(key), key).toThrow(/refused storage key/);
      await expect(media.remove(key), key).resolves.toBeUndefined();
    }
    expect(server.calls).toHaveLength(0);
  });
});

it('gives a PUT extra time by its size and keeps bodyless requests at the header timeout', async () => {
  const server = await fakeS3();
  const media = s3Media({
    endpoint: server.url,
    bucket: BUCKET,
    region: REGION,
    key: KEY_ID,
    secret: SECRET,
    backoffMs: 1,
    headerTimeoutMs: 25,
  });
  try {
    server.slowPut.set('slow-upload.bin', 80);
    // 16 KiB at 128 KiB/s adds 125 ms to the 25 ms header timeout.
    await expect(
      media.write('slow-upload.bin', Buffer.alloc(16 * 1024, 1)),
    ).resolves.toBeUndefined();
    expect(server.objects.get('slow-upload.bin')?.length).toBe(16 * 1024);
    server.objects.set('slow-head.bin', Buffer.from('x'));
    server.slowHead.set('slow-head.bin', 80);
    await expect(media.size('slow-head.bin')).rejects.toThrow(/timed out/);
  } finally {
    await server.close();
  }
});

it('throws on a missing bucket and on a 404 that is not NoSuchKey', async () => {
  await withStore(async (media, server) => {
    server.fail = ({ method, key }) =>
      key === 'bucket.bin' && (method === 'GET' || method === 'DELETE')
        ? { status: 404, code: 'NoSuchBucket', message: 'the bucket does not exist' }
        : null;
    await expect(media.read('bucket.bin')).rejects.toThrow(/GET bucket\.bin: 404 NoSuchBucket/);
    await expect(media.remove('bucket.bin')).rejects.toThrow(
      /DELETE bucket\.bin: 404 NoSuchBucket/,
    );
    server.fail = ({ method, key }) =>
      key === 'html.bin' && (method === 'GET' || method === 'DELETE')
        ? { status: 404, html: '<html>not found</html>' }
        : null;
    await expect(media.read('html.bin')).rejects.toThrow(/GET html\.bin: 404 UnknownError/);
    await expect(media.remove('html.bin')).rejects.toThrow(/DELETE html\.bin: 404 UnknownError/);
    expect(await media.read('missing.bin')).toBeNull();
    await media.remove('missing.bin');
  });
});

it('checks a HEAD 404 with a one-byte ranged GET', async () => {
  await withStore(async (media, server) => {
    expect(await media.size('missing.bin')).toBeNull();
    const probes = server.calls.filter(
      (call) => call.method === 'GET' && call.key === 'missing.bin',
    );
    expect(probes).toHaveLength(1);
    expect(probes[0]?.range).toBe('bytes=0-0');

    server.fail = ({ method, key }) =>
      key === 'bucket.bin' && (method === 'HEAD' || method === 'GET')
        ? { status: 404, code: 'NoSuchBucket' }
        : null;
    await expect(media.size('bucket.bin')).rejects.toThrow(/404 NoSuchBucket/);

    server.fail = ({ method, key }) =>
      key === 'exists.bin' && method === 'HEAD' ? { status: 404, code: 'NoSuchKey' } : null;
    server.objects.set('exists.bin', Buffer.from('x'));
    await expect(media.size('exists.bin')).rejects.toThrow(
      /HEAD exists\.bin: 404 but a ranged GET found the object/,
    );
  });
});

it('keeps the wait between attempts refed so a command is not lost to the exit', async () => {
  const server = await fakeS3();
  const media = s3Media({
    endpoint: server.url,
    bucket: BUCKET,
    region: REGION,
    key: KEY_ID,
    secret: SECRET,
    backoffMs: 37,
  });
  const real = globalThis.setTimeout;
  const seen: NodeJS.Timeout[] = [];
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const timer = real(fn, ms, ...args);
    if (ms === 37) seen.push(timer);
    return timer;
  }) as typeof setTimeout;
  try {
    const bytes = Buffer.from('retry once');
    await media.write('retry.bin', bytes);
    server.fail = ({ method, key, n }) =>
      method === 'GET' && key === 'retry.bin' && n === 1 ? { status: 503, code: 'SlowDown' } : null;
    const reading = media.read('retry.bin');
    await waitFor(() => seen.length > 0);
    expect(seen[0]?.hasRef()).toBe(true);
    expect(await reading).toEqual(bytes);
  } finally {
    globalThis.setTimeout = real;
    await server.close();
  }
});

it('reads 404 as null, and fails on 403 and a lasting 500', async () => {
  await withStore(async (media, server) => {
    expect(await media.size('missing.bin')).toBeNull();
    expect(await media.read('missing.bin')).toBeNull();
    await media.remove('missing.bin');
    await expect(collect(media.open('missing.bin'))).rejects.toThrow(
      /GET missing\.bin: 404 NoSuchKey/,
    );

    server.fail = ({ method, key }) =>
      method === 'HEAD' && key === 'forbidden.bin'
        ? { status: 403, code: 'AccessDenied', message: 'no' }
        : null;
    await expect(media.size('forbidden.bin')).rejects.toThrow(
      /HEAD forbidden\.bin: 403 AccessDenied/,
    );
    expect(server.calls.filter((c) => c.key === 'forbidden.bin')).toHaveLength(1);

    server.fail = ({ key }) =>
      key === 'down.bin' ? { status: 500, code: 'InternalError', message: 'down' } : null;
    await expect(media.size('down.bin')).rejects.toThrow(/HEAD down\.bin: 500 InternalError/);
    expect(server.calls.filter((c) => c.key === 'down.bin')).toHaveLength(3);
  });
});

it('retries 503 and 429 until storage answers', async () => {
  await withStore(async (media, server) => {
    const bytes = Buffer.from('try again');
    await media.write('retry.bin', bytes);
    server.fail = ({ method, key, n }) =>
      method === 'GET' && key === 'retry.bin' && n === 1
        ? { status: 503, code: 'SlowDown' }
        : method === 'GET' && key === 'retry.bin' && n === 2
          ? { status: 429, code: 'TooManyRequests' }
          : null;
    expect(await media.read('retry.bin')).toEqual(bytes);
    expect(server.calls.filter((c) => c.method === 'GET' && c.key === 'retry.bin')).toHaveLength(3);
  });
});

it('makes no request for open streams nobody reads and raises no uncaught error', async () => {
  await withStore(async (media, server) => {
    server.fail = () => ({ status: 403, code: 'AccessDenied', message: 'no' });
    const uncaught: unknown[] = [];
    const listener = (err: unknown) => {
      uncaught.push(err);
    };
    process.on('uncaughtException', listener);
    const streams = Array.from({ length: 5 }, (_, i) => media.open(`unread-${i}.mp4`));
    try {
      await new Promise((done) => setTimeout(done, 50));
      expect(server.calls).toHaveLength(0);
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', listener);
      for (const stream of streams) stream.destroy();
    }
  });
});

it('times out while reading a stalled error body instead of hanging', async () => {
  const server = await fakeS3();
  const media = s3Media({
    endpoint: server.url,
    bucket: BUCKET,
    region: REGION,
    key: KEY_ID,
    secret: SECRET,
    backoffMs: 1,
    headerTimeoutMs: 25,
  });
  try {
    server.fail = () => ({ status: 500, code: 'InternalError', message: 'down', stall: true });
    const result = await Promise.race([
      media.read('stalled.bin').then(
        () => new Error('resolved'),
        (err: Error) => err,
      ),
      new Promise<Error>((done) => setTimeout(() => done(new Error('TEST_TIMEOUT')), 1000)),
    ]);
    expect(result.message).not.toBe('TEST_TIMEOUT');
    expect(result.message).toMatch(/timed out|500/);
    expect(server.calls.filter((c) => c.key === 'stalled.bin')).toHaveLength(3);
  } finally {
    await server.close();
  }
});

it('asks for identity encoding and does not follow a redirect', async () => {
  await withStore(async (media, server) => {
    await media.write('plain.bin', Buffer.from('abc'));
    await media.size('plain.bin');
    await media.read('plain.bin');
    const plain = server.calls.filter((call) => call.key === 'plain.bin');
    expect(plain.map((call) => call.method)).toEqual(['PUT', 'HEAD', 'GET']);
    expect(plain[1]?.acceptEncoding).toBe('identity');
    expect(plain[2]?.acceptEncoding).toBe('identity');

    await media.write('next.bin', Buffer.from('moved'));
    server.redirects.set('old.bin', '/clips/next.bin');
    await expect(media.read('old.bin')).rejects.toThrow(/GET old\.bin: 302/);
    expect(
      server.calls.filter((call) => call.method === 'GET' && call.key === 'next.bin'),
    ).toHaveLength(0);
  });
});

it('a 200 answer to a range request fails instead of handing over the whole file', async () => {
  await withStore(async (media, server) => {
    server.objects.set('full.bin', Buffer.from('0123456789'));
    server.serve200ForRange.add('full.bin');
    await expect(collect(media.open('full.bin', { start: 0, end: 3 }))).rejects.toThrow(/200.*206/);
  });
});

it('aborts the request when the reader is destroyed early', async () => {
  await withStore(async (media, server) => {
    server.objects.set('slow.bin', Buffer.alloc(1024 * 1024, 7));
    server.stall.add('slow.bin');
    const stream = media.open('slow.bin');
    await new Promise<void>((resolve, reject) => {
      stream.once('data', () => resolve());
      stream.once('error', reject);
    });
    stream.destroy();
    await waitFor(() => server.aborts.includes('slow.bin'));
  });
});

it('destroys the stream with an error when the body breaks off midway', async () => {
  await withStore(async (media, server) => {
    server.objects.set('broken.bin', Buffer.alloc(1000, 1));
    server.breakBody.add('broken.bin');
    let received = 0;
    await expect(async () => {
      for await (const chunk of media.open('broken.bin')) received += chunk.byteLength;
    }).rejects.toThrow(/GET broken\.bin/);
    expect(received).toBeGreaterThan(0);
  });
});

it('never puts the key id or secret into an error, even when the bucket echoes them', async () => {
  await withStore(async (media, server) => {
    server.fail = () => ({
      status: 403,
      code: 'AccessDenied',
      message: `secret ${SECRET} key ${KEY_ID}`,
    });
    await expect(media.read('private.bin')).rejects.toMatchObject({
      message: expect.stringContaining('GET private.bin: 403 AccessDenied'),
    });
    try {
      await media.read('private.bin');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain(KEY_ID);
      expect(message).not.toContain('Signature=');
    }
  });
});

it('defaults the S3 header timeout to 20 seconds', () => {
  expect(limits.media.s3HeaderTimeout).toBe(20_000);
});

it('openDeps picks the disk without a bucket, and S3 with the bucket settings', async () => {
  const saved = {
    s3Bucket: env.s3Bucket,
    s3Endpoint: env.s3Endpoint,
    s3Region: env.s3Region,
    s3Key: env.s3Key,
    s3Secret: env.s3Secret,
    mediaDir: env.mediaDir,
    databaseUrl: env.databaseUrl,
    databaseDir: env.databaseDir,
  };
  const settings = env as unknown as Record<string, string>;
  const server = await fakeS3();
  try {
    const folder = mkdtempSync(join(tmpdir(), 's3-open-'));
    settings.s3Bucket = '';
    settings.mediaDir = folder;
    settings.databaseUrl = '';
    settings.databaseDir = 'memory://';
    const diskDeps = await openDeps();
    try {
      expect(Object.keys(diskDeps.media)).toEqual(Object.keys(diskMedia(folder)));
      await diskDeps.media.write('clip.bin', new Uint8Array([1, 2]));
      expect(existsSync(join(folder, 'clip.bin'))).toBe(true);
    } finally {
      await diskDeps.database.close();
    }

    settings.s3Bucket = BUCKET;
    settings.s3Endpoint = server.url;
    settings.s3Region = '';
    settings.s3Key = KEY_ID;
    settings.s3Secret = SECRET;
    const s3Deps = await openDeps();
    try {
      await s3Deps.media.write('from-deps.bin', new Uint8Array([3, 4, 5]));
      expect(await s3Deps.media.read('from-deps.bin')).toEqual(Buffer.from([3, 4, 5]));
      expect(server.objects.has('from-deps.bin')).toBe(true);
    } finally {
      await s3Deps.database.close();
    }
  } finally {
    Object.assign(env, saved);
    await server.close();
  }
});

it('openDeps names the missing S3 variable when a bucket is set', async () => {
  const saved = {
    s3Bucket: env.s3Bucket,
    s3Endpoint: env.s3Endpoint,
    s3Key: env.s3Key,
    s3Secret: env.s3Secret,
  };
  const settings = env as unknown as Record<string, string>;
  try {
    settings.s3Bucket = BUCKET;
    for (const [field, name] of [
      ['s3Endpoint', 'FS_S3_ENDPOINT'],
      ['s3Key', 'FS_S3_KEY'],
      ['s3Secret', 'FS_S3_SECRET'],
    ] as const) {
      settings.s3Endpoint = 'https://storage.example';
      settings.s3Key = KEY_ID;
      settings.s3Secret = SECRET;
      settings[field] = '';
      await expect(openDeps()).rejects.toThrow(new RegExp(`FS_S3_BUCKET is set but .*${name}`));
    }
  } finally {
    Object.assign(env, saved);
  }
});
