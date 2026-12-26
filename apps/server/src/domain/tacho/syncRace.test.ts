// The link lifecycle and a guarded import take one per-organization lock, so on several
// connections they serialize: an unlink that arrives while a guarded import transaction is open
// waits for it and then removes what it marked seen, and an import whose guard already lost the
// race leaves no archive, unit or media behind. Only a database with several connections can show
// the lock boundary: set FS_TEST_DATABASE_URL to a disposable Postgres to run these.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, expect, it, vi } from 'vitest';

const KEY = 'tachosync-key-for-race';
const ROOT = '3f1c2a54-1d1e-4c55-9a0e-1f2a3b4c5d6e';
const CHILD = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const CARD = readFileSync(join(import.meta.dirname, './fixtures/card-gen1.ddd'));
const VIN = 'WDB9634031L123456';
/// The sample VU file with its masked VIN written over by a real-looking one, so it can match.
const VU = (() => {
  const bytes = Buffer.from(readFileSync(join(import.meta.dirname, './fixtures/vu-gen1.ddd')));
  bytes.write(VIN, 390, 'latin1');
  return bytes;
})();
const storedKey = (bytes: Uint8Array) =>
  `tacho/routly-core/${createHash('sha256').update(bytes).digest('hex')}`;

let listing: 'driver' | 'vehicle' = 'driver';
let remoteId = 'd1';
let downloadBytes: Buffer = CARD;
let pauseCompanies: (() => Promise<void>) | undefined;
const item = (company: string) => ({
  id: remoteId,
  fileName: `${remoteId}.ddd`,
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
  if (req.headers['x-api-key'] !== KEY)
    return send(401, { statusCode: 401, message: 'Invalid API key', entries: [] });
  if (url.pathname === '/v1/Companies') {
    await pauseCompanies?.();
    return send(200, {
      id: ROOT,
      name: 'Haulage',
      parentCompanyId: null,
      childCompanies: [{ id: CHILD, name: 'Depot', parentCompanyId: ROOT, childCompanies: [] }],
    });
  }
  if (url.pathname === '/v1/DriverFiles')
    return send(
      200,
      page(listing === 'driver' ? [item(url.searchParams.get('CompanyId') ?? ROOT)] : []),
    );
  if (url.pathname === '/v1/VehicleFiles')
    return send(
      200,
      page(listing === 'vehicle' ? [item(url.searchParams.get('CompanyId') ?? ROOT)] : []),
    );
  if (url.pathname.endsWith('/Download')) {
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(downloadBytes.length),
    });
    return res.end(downloadBytes);
  }
  send(404, { statusCode: 404, message: 'Not found', entries: [] });
});
await new Promise<void>((ready) => remote.listen(0, '127.0.0.1', ready));
afterAll(() => {
  remote.closeAllConnections();
  remote.close();
});

process.env.FS_TACHOSYNC_URL = `http://127.0.0.1:${(remote.address() as { port: number }).port}`;
process.env.FS_TACHOSYNC_BACKOFF_SECONDS = '0.01';
process.env.FS_SECRET_KEY = 'a secret long enough to seal a key with';

const { db, rowsOf } = await import('../../db/client.js');
const { acrossOrgs, asOwner } = await import('../../db/org.js');
const { ORG, organization, tachoFile, tachoSync, tachoSyncSeen, tachoUnit, vehicle } = await import(
  '../../db/schema.js'
);
const { deps } = await import('../../ports/index.js');
const { defaultInstallName, restoreOrganization, softDeleteOrganization } = await import(
  '../settings/index.js'
);
const { linkSync, syncOnce, syncState, unlinkSync } = await import('./index.js');

const pooled = it.skipIf(deps().database.singleConnection);

async function waitForQuery(pattern: RegExp) {
  await vi.waitFor(async () => {
    const [waiting] = await asOwner(() =>
      rowsOf<{ count: number }>(sql`
        select count(*)::int as count from pg_stat_activity
        where wait_event_type = 'Lock' and state = 'active'
          and datname = current_database() and query ~ ${pattern.source}`),
    );
    expect(waiting?.count ?? 0).toBeGreaterThan(0);
  });
}

async function reset() {
  const [org] = await acrossOrgs(() => db.select().from(organization));
  if (org?.deletedAt) await restoreOrganization(ORG);
  await acrossOrgs(() => db.delete(tachoSyncSeen));
  await acrossOrgs(() => db.delete(tachoSync));
  await db.delete(tachoUnit);
  await db.delete(tachoFile);
  await db.delete(vehicle);
  for (const key of [storedKey(CARD), storedKey(VU)]) await deps().media.remove(key);
}

/// Holds an uncommitted seen row with the key intake's marker will insert, so its record write
/// waits while the guarded transaction holds the link and organization locks.
async function holdSeen(kind: 'driver' | 'vehicle', remoteId: string) {
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  let inserted = () => {};
  const ready = new Promise<void>((done) => {
    inserted = done;
  });
  const done = db
    .transaction(async (tx) => {
      await tx.insert(tachoSyncSeen).values({ kind, remoteId });
      inserted();
      await held;
      throw new Error('helper rolls back');
    })
    .catch(() => undefined);
  await ready;
  return { release, done };
}

afterEach(async () => {
  pauseCompanies = undefined;
  listing = 'driver';
  remoteId = 'd1';
  downloadBytes = CARD;
  await reset();
});

pooled('only a live organization can link TachoSync', async () => {
  await reset();
  let release = () => {};
  const resume = new Promise<void>((done) => (release = done));
  let arrived = () => {};
  const reached = new Promise<void>((done) => (arrived = done));
  pauseCompanies = async () => {
    arrived();
    await resume;
  };
  const linking = linkSync(KEY, ROOT);
  await reached;
  try {
    // Deletion must commit before the remote answer arrives; without a live-organization guard at
    // commit, this link would recreate an integration into an organization whose access is closed.
    expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
  } finally {
    release();
  }
  await expect(linking).resolves.toEqual({ error: 'organization is already deleted', status: 409 });
  expect(await acrossOrgs(() => db.select().from(tachoSync))).toEqual([]);
});

pooled('an unlink waits for a guarded seen write and leaves no imported count', async () => {
  expect(await linkSync(KEY, ROOT)).toMatchObject({ configured: true, imported: 0 });
  remoteId = 'd1';
  await syncOnce(new Date('2026-12-01T00:00:00Z'));
  const afterFirst = await syncState();
  expect(afterFirst).toMatchObject({ configured: true, imported: 1 });

  // The next pass gets a new remote id for the same bytes, so intake takes the known-file path and
  // writes only its seen marker. The helper blocks that marker insert while the guarded transaction
  // holds the link and organization locks.
  remoteId = 'd2';
  const blocked = await holdSeen('driver', 'd2');
  let unlinking: Promise<boolean> | undefined;
  try {
    const passing = syncOnce(new Date('2026-12-02T00:00:00Z'));
    await waitForQuery(/tacho_sync_seen/i);
    unlinking = unlinkSync();
    // The unlink waits for the guarded transaction's per-organization lock; deleting the seen rows
    // first and waiting on the link row would let the marker land after the deletion.
    await waitForQuery(/pg_advisory_xact_lock/i);
    blocked.release();
    await blocked.done;
    await passing;
    await unlinking;
  } finally {
    blocked.release();
    await blocked.done;
  }
  expect(await syncState()).toMatchObject({ configured: false, imported: 0 });
  expect(await acrossOrgs(() => db.select().from(tachoSyncSeen))).toEqual([]);
  // A later link of the same company keeps no stale marker from the invalidated pass.
  expect(await linkSync(KEY, ROOT)).toMatchObject({ configured: true, imported: 0 });
});

pooled('an unlink waits for a guarded file transaction and then clears its marker', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'u-race-vu', ident: 'u-race-vu', name: 'Race van', vin: VIN });
  expect(await linkSync(KEY, ROOT)).toMatchObject({ configured: true, imported: 0 });
  listing = 'vehicle';
  remoteId = 'v1';
  downloadBytes = VU;

  // An open transaction that inserted the unit row makes intake's `on conflict do nothing` wait
  // inside its file transaction, after its guard took the organization lock and the link row.
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  let inserted = () => {};
  const ready = new Promise<void>((done) => {
    inserted = done;
  });
  const helper = db.transaction(async (tx) => {
    await tx.insert(tachoUnit).values({ vehicleId: 'u-race-vu', trackedFrom: '2026-01-01' });
    inserted();
    await held;
  });
  await ready;
  let unlinking: Promise<boolean> | undefined;
  try {
    const passing = syncOnce(new Date('2026-12-01T00:00:00Z'));
    await waitForQuery(/tacho_unit/i);
    unlinking = unlinkSync();
    // Serialized after the file transaction: the unlink waits for it before touching seen or link.
    await waitForQuery(/pg_advisory_xact_lock/i);
    release();
    await helper;
    await passing;
    await unlinking;
  } finally {
    release();
    await helper;
  }
  // The import committed before the unlink it was serialized ahead of; the unlink still clears
  // its seen marker and the link itself.
  expect(await acrossOrgs(() => db.select({ id: tachoFile.id }).from(tachoFile))).toHaveLength(1);
  expect(await db.select().from(tachoUnit)).toHaveLength(1);
  expect(await acrossOrgs(() => db.select().from(tachoSyncSeen))).toEqual([]);
  expect(await syncState()).toMatchObject({ configured: false, imported: 0 });
});

pooled(
  'a relink waits for a guarded seen write and leaves no marker for the new company',
  async () => {
    expect(await linkSync(KEY, ROOT)).toMatchObject({ configured: true, imported: 0 });
    const blocked = await holdSeen('driver', 'd1');
    let relinking: ReturnType<typeof linkSync> | undefined;
    try {
      const passing = syncOnce(new Date('2026-12-01T00:00:00Z'));
      await waitForQuery(/tacho_sync_seen/i);
      relinking = linkSync(KEY, CHILD);
      // The replacement waits for the guarded file and seen transaction before replacing the link.
      await waitForQuery(/pg_advisory_xact_lock/i);
      blocked.release();
      await blocked.done;
      await passing;
      await relinking;
    } finally {
      blocked.release();
      await blocked.done;
    }
    expect(await relinking).toMatchObject({
      configured: true,
      company: { id: CHILD },
      checkpoint: null,
      lastRunAt: null,
      imported: 0,
    });
    expect(await acrossOrgs(() => db.select().from(tachoSyncSeen))).toEqual([]);
    // The archive landed in the transaction serialized ahead of the relink; the new company keeps no
    // marker or imported count for it.
    expect(await acrossOrgs(() => db.select({ id: tachoFile.id }).from(tachoFile))).toHaveLength(1);
  },
);
