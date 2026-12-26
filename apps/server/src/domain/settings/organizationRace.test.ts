// A first settings write and organization deletion need opposite row locks. The temporary trigger
// widens the window between the insert's BEFORE row work and its organization foreign-key check;
// it needs several connections, so set FS_TEST_DATABASE_URL to a disposable PostgreSQL database.
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db, rowsOf } = await import('../../db/client.js');
const { acrossOrgs, asOwner, withOrg } = await import('../../db/org.js');
const { organization, sensorTemplate, setting } = await import('../../db/schema.js');
const { deps } = await import('../../ports/index.js');
const {
  changeSettings,
  defaultInstallName,
  readSettings,
  restoreOrganization,
  softDeleteOrganization,
} = await import('./index.js');

const pooled = it.skipIf(deps().database.singleConnection);
const RACE_ORG = 'routly-settings-lock-race';
const PAUSE = 'routly_test_822_pause_setting';
const PAUSE_DELETE = 'routly_test_822_pause_deletion';
const TRIGGER = 'routly_test_822_setting';
const DELETE_TRIGGER = 'routly_test_822_deletion';

async function raceTuple() {
  const [row] = await acrossOrgs(() =>
    rowsOf<{ tid: string }>(
      sql`select ctid::text as tid from "organization" where id = ${RACE_ORG}`,
    ),
  );
  const fields = /^\((\d+),(\d+)\)$/.exec(row?.tid ?? '');
  expect(fields).not.toBeNull();
  return { page: Number(fields![1]), tuple: Number(fields![2]) };
}

/// Both sides of each wait name their exact object and known blocker. Advisory lock 822 is its
/// own test namespace; bigint keys have classid 0 and objsubid 1. The second barrier takes 823.
/// Once PostgreSQL grants the row's tuple lock, it waits for the holder's transaction ID instead;
/// the tuple target binds its organization row, while the transaction target binds holder.backend_xid.
async function waitForLock(
  query: string,
  mode: 'advisory' | 'organization',
  holderPid: number,
  key: number,
  row?: { page: number; tuple: number },
) {
  const target =
    mode === 'advisory'
      ? "waiting.locktype = 'advisory' and waiting.classid = 0 and waiting.objid = $3::int and waiting.objsubid = 1"
      : "((waiting.locktype = 'tuple' and waiting.relation = 'organization'::regclass and waiting.page = $3 and waiting.tuple = $4)\n         or (waiting.locktype = 'transactionid' and waiting.transactionid = holder.backend_xid))";
  return await vi.waitFor(async () => {
    const { rows } = await asOwner(() =>
      deps().database.raw(
        `select waiting.pid from pg_locks waiting
       join pg_stat_activity waiter using (pid)
       join pg_stat_activity holder on holder.pid = $2
       where not waiting.granted and ${target}
         and waiter.wait_event_type = 'Lock' and waiter.state = 'active'
         and waiter.datname = current_database() and waiter.query ~ $1
         and $2 = any (pg_blocking_pids(waiting.pid))`,
        mode === 'advisory'
          ? [query, holderPid, key]
          : [query, holderPid, row?.page ?? null, row?.tuple ?? null],
      ),
    );
    expect(rows).toHaveLength(1);
    return Number(rows[0]!.pid);
  });
}

/// An explicit database barrier holds a test-only trigger, never a production hook. The key keeps
/// the two barriers independent; this transaction holds no row in another organization's settings.
async function holdTrigger(key: number) {
  const client = new pg.Client({ connectionString: process.env.FS_TEST_DATABASE_URL });
  await client.connect();
  await client.query('begin');
  await client.query('select pg_advisory_xact_lock($1)', [key]);
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  const done = (async () => {
    await parked;
    await client.query('commit');
  })().finally(() => client.end());
  const {
    rows: [backend],
  } = await client.query<{ pid: number }>('select pg_backend_pid()::int as pid');
  expect(backend?.pid).toBeTypeOf('number');
  return { release, done, pid: backend!.pid };
}

/// Drops test-only catalog objects even when an unfixed interleaving is detected as a deadlock.
async function removePause() {
  await asOwner(() => db.execute(sql.raw(`drop trigger if exists ${TRIGGER} on "setting"`)));
  await asOwner(() => db.execute(sql.raw(`drop function if exists ${PAUSE}()`)));
  await asOwner(() =>
    db.execute(sql.raw(`drop trigger if exists ${DELETE_TRIGGER} on "organization"`)),
  );
  await asOwner(() => db.execute(sql.raw(`drop function if exists ${PAUSE_DELETE}()`)));
}

/// A test trigger, never a production hook, holds the insert just before PostgreSQL's foreign-key
/// trigger asks for KEY SHARE on the organization. The predicate leaves every other file's rows
/// alone on a shared PostgreSQL URL. Before the guard, deletion can then take UPDATE and wait on
/// the settings rows which the writer already holds.
async function pauseFirstFleetName() {
  await removePause();
  await asOwner(() =>
    db.execute(
      sql.raw(`
      create function ${PAUSE}() returns trigger language plpgsql as $$
      begin
        perform pg_advisory_xact_lock(822);
        return new;
      end
      $$;
    `),
    ),
  );
  await asOwner(() =>
    db.execute(
      sql.raw(`
      create trigger ${TRIGGER} before insert on "setting"
      for each row when (new.key = 'fleetName' and new.org_id = '${RACE_ORG}')
      execute function ${PAUSE}()
    `),
    ),
  );
}

/// Stop the actual deletion function after its organization and settings locks but before the
/// marker becomes visible. Releasing this barrier lets its existing transaction commit normally.
async function pauseDeletion() {
  await asOwner(() =>
    db.execute(
      sql.raw(`
      create function ${PAUSE_DELETE}() returns trigger language plpgsql as $$
      begin
        perform pg_advisory_xact_lock(823);
        return new;
      end
      $$;
    `),
    ),
  );
  await asOwner(() =>
    db.execute(
      sql.raw(`
      create trigger ${DELETE_TRIGGER} before update of deleted_at on "organization"
      for each row when (new.id = '${RACE_ORG}' and new.deleted_at is not null)
      execute function ${PAUSE_DELETE}()
    `),
    ),
  );
}

async function cleanRace() {
  /// Sensor-template entries cascade to their template, but their organization does not. Delete
  /// only the fixture's rows so no soft-deleted organization remains visible to eachOrg/all.
  await acrossOrgs(async () => {
    await db.delete(sensorTemplate).where(eq(sensorTemplate.orgId, RACE_ORG));
    await db.delete(setting).where(eq(setting.orgId, RACE_ORG));
    await db.delete(organization).where(eq(organization.id, RACE_ORG));
  });
}

beforeEach(async () => {
  await removePause();
  await cleanRace();
  await acrossOrgs(() =>
    db
      .insert(organization)
      .values({ id: RACE_ORG, name: 'Settings race' })
      .onConflictDoUpdate({
        target: organization.id,
        set: { name: 'Settings race', deletedAt: null },
      }),
  );
  await withOrg(RACE_ORG, () => changeSettings({ installName: defaultInstallName }));
});

afterEach(async () => {
  await removePause();
  await cleanRace();
});

pooled(
  'a first settings write and deletion take the organization lock before settings',
  async () => {
    await pauseFirstFleetName();
    const pause = await holdTrigger(822);
    let writing: ReturnType<typeof changeSettings> | undefined;
    let deleting: ReturnType<typeof softDeleteOrganization> | undefined;
    const settled: Promise<unknown>[] = [];
    try {
      writing = withOrg(RACE_ORG, () => changeSettings({ fleetName: 'Depot' }));
      settled.push(writing.catch(() => undefined));
      // The writer already holds live-organization KEY SHARE before any deletion starts.
      const writerPid = await waitForLock('insert into "setting"', 'advisory', pause.pid, 822);
      const row = await raceTuple();
      deleting = withOrg(RACE_ORG, () => softDeleteOrganization(defaultInstallName));
      settled.push(deleting.catch(() => undefined));
      await waitForLock('for update', 'organization', writerPid, 822, row);
      pause.release();
      await pause.done;
      const [written, deleted] = await Promise.all([writing, deleting]);
      expect(written).toMatchObject({ changed: ['fleetName'], saved: { fleetName: 'Depot' } });
      expect(deleted).toEqual({ ok: true });
    } finally {
      pause.release();
      await pause.done;
      await Promise.all(settled);
    }
    await restoreOrganization(RACE_ORG);
    expect(await withOrg(RACE_ORG, () => readSettings())).toMatchObject({
      fleetName: 'Depot',
      installName: defaultInstallName,
    });
  },
);

pooled('a waiting settings write sees a concurrent deletion commit without writing', async () => {
  await pauseDeletion();
  const pause = await holdTrigger(823);
  let writing: ReturnType<typeof changeSettings> | undefined;
  let deleting: ReturnType<typeof softDeleteOrganization> | undefined;
  const settled: Promise<unknown>[] = [];
  try {
    deleting = withOrg(RACE_ORG, () => softDeleteOrganization(defaultInstallName));
    settled.push(deleting.catch(() => undefined));
    const deletionPid = await waitForLock('update "organization"', 'advisory', pause.pid, 823);
    expect(
      await acrossOrgs(async () =>
        db
          .select({ deletedAt: organization.deletedAt })
          .from(organization)
          .where(eq(organization.id, RACE_ORG)),
      ),
    ).toEqual([{ deletedAt: null }]);
    const row = await raceTuple();
    writing = withOrg(RACE_ORG, () => changeSettings({ fleetName: 'Too late' }));
    settled.push(writing.catch(() => undefined));
    await waitForLock('for key share', 'organization', deletionPid, 823, row);
    pause.release();
    await pause.done;
    expect(await deleting).toEqual({ ok: true });
    expect(
      await acrossOrgs(async () =>
        db
          .select({ deletedAt: organization.deletedAt })
          .from(organization)
          .where(eq(organization.id, RACE_ORG)),
      ),
    ).toMatchObject([{ deletedAt: expect.any(Date) }]);
    expect(await writing).toEqual({ error: 'organization is already deleted' });
    expect(
      await acrossOrgs(async () =>
        db
          .select({ key: setting.key, value: setting.value })
          .from(setting)
          .where(eq(setting.orgId, RACE_ORG)),
      ),
    ).toEqual([{ key: 'installName', value: defaultInstallName }]);
  } finally {
    pause.release();
    await pause.done;
    await Promise.all(settled);
  }
});
