// The TachoSync import against a stand-in for its REST API, through buildApp() so the drift check
// holds every answer. The stand-in answers the way the published OpenAPI document says it does.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

const KEY = 'tachosync-key-for-the-test';
const ROOT = '3f1c2a54-1d1e-4c55-9a0e-1f2a3b4c5d6e';
const CHILD = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, '../domain/tacho/fixtures', name));
const VU = fixture('vu-gen1.ddd');
const BYTES: Record<string, Buffer> = {
  d1: fixture('card-gen1.ddd'),
  d2: fixture('card-gen2.ddd'),
  dChild: fixture('card-gen1.ddd'),
  v1: VU,
  vCut: VU.subarray(0, Math.floor(VU.length * 0.7)),
};

const asked: URL[] = [];
const downloads: Record<string, number> = {};
let busyOnce = true;
let cutting = true;
/// While set, the stand-in takes a request and does not answer it.
let silent: Promise<void> | null = null;
const item = (id: string, company: string) => ({
  id,
  fileName: `${id}.ddd`,
  downloadTime: '2026-12-01T08:00:00Z',
  company: { id: company, name: company === ROOT ? 'Haulage' : 'Depot', isRoot: company === ROOT },
});
const page = (items: unknown[], n: number, of: number) => ({
  page: n,
  totalPages: of,
  pageSize: items.length,
  totalCount: items.length,
  hasPrevious: n > 1,
  hasNext: n < of,
  items,
});

const remote: Server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://remote');
  asked.push(url);
  await silent;
  const send = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.headers['x-api-key'] !== KEY)
    return send(401, { statusCode: 401, message: 'Invalid API key', entries: [] });
  if (url.pathname === '/v1/Companies')
    return send(200, {
      id: ROOT,
      name: 'Haulage',
      parentCompanyId: null,
      childCompanies: [{ id: CHILD, name: 'Depot', parentCompanyId: ROOT, childCompanies: [] }],
    });
  if (url.pathname === '/v1/DriverFiles')
    return url.searchParams.get('PageNumber') === '1'
      ? send(200, page([item('d1', ROOT), item('dChild', CHILD)], 1, 2))
      : send(200, page([item('d2', ROOT)], 2, 2));
  if (url.pathname === '/v1/VehicleFiles')
    return send(200, page([item('v1', ROOT), item('vCut', ROOT)], 1, 1));
  if (url.pathname.endsWith('/Download')) {
    const id = url.searchParams.get('Ids') ?? '';
    downloads[id] = (downloads[id] ?? 0) + 1;
    if (id === 'v1' && busyOnce) {
      busyOnce = false;
      return send(429, { statusCode: 429, message: 'Too many requests', entries: [] });
    }
    if (id === 'unsized') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.write(VU);
      res.write(VU);
      return res.end();
    }
    const bytes = BYTES[id] as Buffer;
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(bytes.length),
    });
    if (id === 'vCut' && cutting) {
      res.flushHeaders();
      res.write(bytes.subarray(0, bytes.length >> 1));
      return res.socket?.destroy();
    }
    return res.end(bytes);
  }
  send(404, { statusCode: 404, message: 'Not found', entries: [] });
});
await new Promise<void>((ready) => remote.listen(0, '127.0.0.1', ready));
afterAll(() => remote.close());

process.env.FS_TACHOSYNC_URL = `http://127.0.0.1:${(remote.address() as { port: number }).port}`;
process.env.FS_TACHOSYNC_BACKOFF_SECONDS = '0.01';
process.env.FS_SECRET_KEY = 'a secret long enough to seal a key with';

const { db } = await import('../db/client.js');
const { audit, tachoFile, tachoSync, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { env } = await import('../config/env.js');
const { limits } = await import('../config/limits.js');
const { remoteDownload } = await import('../infra/tachosync.js');
const { backgroundSettled } = await import('../infra/background.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values([person('owner', 'owner'), person('operator', 'operator')]);

const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('owner');
const asOperator = await signIn('operator');
const call = (method: string, path: string, cookie = asOwner, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
type State = {
  configured: boolean;
  company: { id: string; name: string } | null;
  canStore: boolean;
  checkpoint: string | null;
  running: boolean;
  lastRunAt: string | null;
  lastError: string | null;
  imported: number;
};
/// Asks for an import and answers with what the state says once it has ended.
async function imported() {
  expect((await call('POST', '/v1/tacho/sync/run')).status).toBe(200);
  await backgroundSettled();
  return json<State>(call('GET', '/v1/tacho/sync'));
}
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;

it('lists the companies a key reaches and refuses a key TachoSync refuses', async () => {
  const bad = await call('POST', '/v1/tacho/sync/companies', asOwner, { apiKey: 'wrong' });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: 'TachoSync refused this API key' });
  const { companies } = await json<{ companies: { id: string; parentId: string | null }[] }>(
    call('POST', '/v1/tacho/sync/companies', asOwner, { apiKey: KEY }),
  );
  expect(companies).toEqual([
    { id: ROOT, name: 'Haulage', parentId: null },
    { id: CHILD, name: 'Depot', parentId: ROOT },
  ]);
});

it('lets only an owner link TachoSync, and an operator read that it is linked', async () => {
  expect(
    (await call('PUT', '/v1/tacho/sync', asOperator, { apiKey: KEY, companyId: ROOT })).status,
  ).toBe(403);
  const stranger = await call('PUT', '/v1/tacho/sync', asOwner, {
    apiKey: KEY,
    companyId: '00000000-0000-4000-8000-000000000000',
  });
  expect(stranger.status).toBe(400);
  const linked = await call('PUT', '/v1/tacho/sync', asOwner, { apiKey: KEY, companyId: ROOT });
  expect(linked.status).toBe(200);
  const state = await json<State>(call('GET', '/v1/tacho/sync', asOperator));
  expect(state).toMatchObject({ configured: true, company: { id: ROOT, name: 'Haulage' } });
  expect(JSON.stringify(state)).not.toContain(KEY);
  const [row] = await db.select().from(tachoSync);
  expect(row?.apiKey).not.toContain(KEY);
});

it('imports the linked company page by page, retries a busy answer and holds a cut download', async () => {
  const before = Date.now();
  const first = await imported();
  const driverAsk = asked.find((u) => u.pathname === '/v1/DriverFiles');
  expect(driverAsk?.searchParams.get('CompanyId')).toBe(ROOT);
  expect(Date.parse(driverAsk?.searchParams.get('From') ?? '')).toBeLessThan(
    before - 700 * 86_400_000,
  );
  expect(downloads.dChild).toBeUndefined();
  expect(downloads.v1).toBe(2);
  expect(first.imported).toBe(3);
  expect(first.lastError).toMatch(/vCut\.ddd/);
  expect(first.checkpoint).toBeNull();
  cutting = false;

  const second = await imported();
  expect(second).toMatchObject({ imported: 4, lastError: null });
  expect(second.checkpoint).not.toBeNull();
  expect(downloads).toMatchObject({ d1: 1, d2: 1, v1: 2 });
  const files = await db.select({ source: tachoFile.source }).from(tachoFile);
  expect(files.filter((f) => f.source === 'tachosync')).toHaveLength(4);

  asked.length = 0;
  await imported();
  const from = Date.parse(
    asked.find((u) => u.pathname === '/v1/DriverFiles')?.searchParams.get('From') ?? '',
  );
  expect(Date.parse(second.checkpoint ?? '') - from).toBe(48 * 3_600_000);
  expect(downloads).toMatchObject({ d1: 1, d2: 1, v1: 2, vCut: 2 });
});

it('answers at once while TachoSync does not, and starts no second import beside the first', async () => {
  const before = await json<State>(call('GET', '/v1/tacho/sync'));
  let release = () => {};
  silent = new Promise<void>((done) => (release = done));
  asked.length = 0;
  try {
    const started = await json<State>(call('POST', '/v1/tacho/sync/run'));
    expect(started).toMatchObject({ running: true, lastRunAt: before.lastRunAt });
    expect(await json<State>(call('POST', '/v1/tacho/sync/run'))).toMatchObject({ running: true });
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(await json<State>(call('GET', '/v1/tacho/sync'))).toMatchObject({ running: true });
  } finally {
    silent = null;
    release();
  }
  await backgroundSettled();
  const ended = await json<State>(call('GET', '/v1/tacho/sync'));
  expect(ended).toMatchObject({ running: false, lastError: null });
  expect(Date.parse(ended.lastRunAt ?? '')).toBeGreaterThan(Date.parse(before.lastRunAt ?? ''));
  expect(asked.filter((u) => u.pathname === '/v1/VehicleFiles')).toHaveLength(1);
}, 10_000);

it('never writes the key into the audit', async () => {
  const rows = await db.select().from(audit);
  const actions = rows.map((r) => r.action);
  expect(actions).toEqual(expect.arrayContaining(['tacho.sync.link', 'tacho.sync.run']));
  expect(JSON.stringify(rows)).not.toContain(KEY);
});

it('refuses to store a key when the install has no secret to seal it with', async () => {
  const kept = env.secretKey;
  (env as { secretKey: string }).secretKey = '';
  try {
    const res = await call('PUT', '/v1/tacho/sync', asOwner, { apiKey: KEY, companyId: ROOT });
    expect(res.status).toBe(409);
  } finally {
    (env as { secretKey: string }).secretKey = kept;
  }
});

it('unlinks and forgets what it imported', async () => {
  expect((await call('DELETE', '/v1/tacho/sync')).status).toBe(200);
  expect(await json<State>(call('GET', '/v1/tacho/sync'))).toMatchObject({
    configured: false,
    imported: 0,
  });
  expect((await call('POST', '/v1/tacho/sync/run')).status).toBe(404);
});

it('stops reading a download past the limit when it gives no length', async () => {
  const was = limits.tacho.fileBytes;
  limits.tacho.fileBytes = VU.length;
  try {
    await expect(remoteDownload(KEY, 'vehicle', 'unsized')).rejects.toThrow(
      'the file is over the upload limit',
    );
  } finally {
    limits.tacho.fileBytes = was;
  }
});
