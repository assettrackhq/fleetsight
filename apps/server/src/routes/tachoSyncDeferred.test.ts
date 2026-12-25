// Sync now must answer while the import is still away: a deferred TachoSync answer shows the
// route waits for the whole run before the background import exists.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const KEY = 'tachosync-key-for-the-test';
const ROOT = '3f1c2a54-1d1e-4c55-9a0e-1f2a3b4c5d6e';
const CARD = readFileSync(join(import.meta.dirname, '../domain/tacho/fixtures', 'card-gen1.ddd'));

const release = () => {};
const deferred = () => {
  let resolve = release;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const gate = deferred();
const arrived = deferred();
let hold = true;
let listCalls = 0;
let downloads = 0;

const item = (id: string, company: string) => ({
  id,
  fileName: `${id}.ddd`,
  downloadTime: '2026-12-01T08:00:00Z',
  company: { id: company, name: 'Haulage', isRoot: true },
});
const page = (items: unknown[]) => ({
  page: 1,
  totalPages: 1,
  pageSize: items.length,
  totalCount: items.length,
  hasPrevious: false,
  hasNext: false,
  items,
});

const remote: Server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://remote');
  const send = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    if (req.headers['x-api-key'] !== KEY)
      return send(401, { statusCode: 401, message: 'Invalid API key', entries: [] });
    if (url.pathname === '/v1/Companies')
      return send(200, {
        id: ROOT,
        name: 'Haulage',
        parentCompanyId: null,
        childCompanies: [],
      });
    if (url.pathname === '/v1/DriverFiles') {
      listCalls += 1;
      if (hold) {
        arrived.resolve();
        await gate.promise;
      }
      return send(200, page([item('d1', ROOT)]));
    }
    if (url.pathname === '/v1/VehicleFiles') return send(200, page([]));
    if (url.pathname.endsWith('/Download')) {
      downloads += 1;
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(CARD.length),
      });
      return res.end(CARD);
    }
    send(404, { statusCode: 404, message: 'Not found', entries: [] });
  } catch {
    res.destroy();
  }
});
await new Promise<void>((ready) => remote.listen(0, '127.0.0.1', ready));
afterAll(() => {
  remote.closeAllConnections();
  remote.close();
});

process.env.FS_TACHOSYNC_URL = `http://127.0.0.1:${(remote.address() as { port: number }).port}`;
process.env.FS_TACHOSYNC_BACKOFF_SECONDS = '0.01';
process.env.FS_SECRET_KEY = 'a secret long enough to seal a key with';

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const owner: User = {
  id: 'owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
await db.insert(user).values(owner);

const app = buildApp(deps());
const signedIn = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: owner.email, password: PASSWORD }),
});
const asOwner = signedIn.headers.get('set-cookie') ?? '';
const call = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie: asOwner },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
type State = {
  configured: boolean;
  company: { id: string; name: string } | null;
  checkpoint: string | null;
  lastRunAt: string | null;
  lastError: string | null;
  imported: number;
};
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;

const PROMPT_MS = 500;
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`waited more than ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitFor<T>(ask: () => Promise<T | undefined>, ms = 5_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const got = await ask();
    if (got !== undefined) return got;
    if (Date.now() >= deadline) throw new Error('the import did not finish');
    await new Promise((done) => setTimeout(done, 10));
  }
}

it('answers Sync now while the import waits, and asks again without a second run', async () => {
  const linked = await call('PUT', '/v1/tacho/sync', { apiKey: KEY, companyId: ROOT });
  expect(linked.status).toBe(200);

  let first: Promise<Response> | undefined;
  try {
    first = Promise.resolve(call('POST', '/v1/tacho/sync/run'));
    const res = await within(PROMPT_MS, first);
    expect(res.status).toBe(200);
    const started = (await res.json()) as State;
    expect(started).toMatchObject({ configured: true, company: { id: ROOT } });
    expect(started.lastRunAt).toBeNull();

    await within(PROMPT_MS, arrived.promise);
    expect(listCalls).toBe(1);

    const again = await within(PROMPT_MS, Promise.resolve(call('POST', '/v1/tacho/sync/run')));
    expect(again.status).toBe(200);
    expect(listCalls).toBe(1);

    hold = false;
    gate.resolve();
    const done = await waitFor(async () => {
      const state = await json<State>(call('GET', '/v1/tacho/sync'));
      return state.lastRunAt ? state : undefined;
    });
    expect(done).toMatchObject({ configured: true, imported: 1, lastError: null });
    expect(done.checkpoint).not.toBeNull();
    await new Promise((done) => setTimeout(done, 100));
    expect(listCalls).toBe(1);
    expect(downloads).toBe(1);
  } finally {
    hold = false;
    gate.resolve();
    await first?.catch(() => undefined);
  }
});
