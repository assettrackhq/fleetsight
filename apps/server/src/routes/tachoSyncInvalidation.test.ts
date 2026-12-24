// A pass that started against one link must not finish against another, or after the organization
// is deleted: its late completion leaves the new link without a result and imports nothing stale.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Jobs } from '../ports/index.js';

const KEY = 'tachosync-key-for-invalidation';
const ROOT = '3f1c2a54-1d1e-4c55-9a0e-1f2a3b4c5d6e';
const CHILD = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const CARD = readFileSync(join(import.meta.dirname, '../domain/tacho/fixtures/card-gen1.ddd'));

type Hold = {
  arrived: Promise<void>;
  released: Promise<void>;
  signal: () => void;
  release: () => void;
};
let heldList: Hold | null = null;
const holdNextList = (): Hold => {
  let signal = () => {};
  let release = () => {};
  const hold: Hold = {
    arrived: new Promise<void>((done) => {
      signal = done;
    }),
    released: new Promise<void>((done) => {
      release = done;
    }),
    signal: () => signal(),
    release: () => release(),
  };
  heldList = hold;
  return hold;
};
let listCalls = 0;
let downloads = 0;

const item = (company: string) => ({
  id: 'd1',
  fileName: 'd1.ddd',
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
        childCompanies: [{ id: CHILD, name: 'Depot', parentCompanyId: ROOT, childCompanies: [] }],
      });
    if (url.pathname === '/v1/DriverFiles') {
      listCalls += 1;
      const held = heldList;
      if (held) {
        heldList = null;
        held.signal();
        await held.released;
      }
      return send(200, page([item(url.searchParams.get('CompanyId') ?? ROOT)]));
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
const { acrossOrgs } = await import('../db/org.js');
const { tachoFile, tachoSync, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { timerJobs } = await import('../ports/timers.js');
const { buildApp } = await import('../app.js');
const { defaultInstallName, softDeleteOrganization } = await import('../domain/settings/index.js');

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
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
await db.insert(user).values(owner);

const errors: unknown[] = [];
const baseJobs = timerJobs((_name, err) => errors.push(err));
const startedRuns: Promise<void>[] = [];
const jobs: Jobs = {
  ...baseJobs,
  background(name, work) {
    let done = () => {};
    const finished = new Promise<void>((resolve) => {
      done = resolve;
    });
    const started = baseJobs.background(name, async (signal) => {
      try {
        return await work(signal);
      } finally {
        done();
      }
    });
    if (started) startedRuns.push(finished);
    return started;
  },
};
const app = buildApp({ ...deps(), jobs });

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

async function startAndHold(): Promise<Hold> {
  const hold = holdNextList();
  const before = startedRuns.length;
  const res = await call('POST', '/v1/tacho/sync/run');
  expect(res.status).toBe(200);
  expect(startedRuns.length).toBe(before + 1);
  await hold.arrived;
  return hold;
}

async function settle(): Promise<void> {
  const started = startedRuns.at(-1);
  expect(started).toBeDefined();
  await started;
  startedRuns.length = 0;
  expect(errors).toEqual([]);
}

it('drops a pass whose link is removed while the remote list is away', async () => {
  expect((await call('PUT', '/v1/tacho/sync', { apiKey: KEY, companyId: ROOT })).status).toBe(200);
  const hold = await startAndHold();
  expect(listCalls).toBe(1);
  expect((await call('DELETE', '/v1/tacho/sync')).status).toBe(200);
  hold.release();
  await settle();
  expect(await acrossOrgs(() => db.select().from(tachoSync))).toEqual([]);
  expect(await acrossOrgs(() => db.select().from(tachoFile))).toEqual([]);
  expect(downloads).toBe(0);
});

it('leaves a relinked company without the result of the earlier pass', async () => {
  expect((await call('PUT', '/v1/tacho/sync', { apiKey: KEY, companyId: ROOT })).status).toBe(200);
  const hold = await startAndHold();
  expect(listCalls).toBe(2);
  const relinked = await call('PUT', '/v1/tacho/sync', { apiKey: KEY, companyId: CHILD });
  expect(relinked.status).toBe(200);
  hold.release();
  await settle();
  expect(await json<State>(call('GET', '/v1/tacho/sync'))).toMatchObject({
    configured: true,
    company: { id: CHILD },
    checkpoint: null,
    lastRunAt: null,
    lastError: null,
    imported: 0,
  });
  expect(await acrossOrgs(() => db.select().from(tachoFile))).toEqual([]);
  expect(downloads).toBe(0);
});

it('leaves the link without a result when the organization is deleted during the pass', async () => {
  const hold = await startAndHold();
  expect(listCalls).toBe(3);
  expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
  hold.release();
  await settle();
  const [row] = await acrossOrgs(() => db.select().from(tachoSync));
  expect(row?.checkpoint).toBeNull();
  expect(row?.lastRunAt).toBeNull();
  expect(row?.lastError).toBeNull();
  expect(downloads).toBe(0);
});
