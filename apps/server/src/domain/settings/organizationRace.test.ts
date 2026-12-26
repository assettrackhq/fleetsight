// A first settings write and organization deletion need opposite row locks. The temporary trigger
// widens the window between the insert's BEFORE row work and its organization foreign-key check;
// it needs several connections, so set FS_TEST_DATABASE_URL to a disposable PostgreSQL database.
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db, rowsOf } = await import('../../db/client.js');
const { acrossOrgs, asOwner, withOrg } = await import('../../db/org.js');
const { organization, setting } = await import('../../db/schema.js');
const { deps } = await import('../../ports/index.js');
const {
  changeSettings,
  defaultInstallName,
  lockLiveOrganization,
  readSettings,
  restoreOrganization,
  softDeleteOrganization,
} = await import('./index.js');

const pooled = it.skipIf(deps().database.singleConnection);
const RACE_ORG = 'routly-settings-lock-race';
const PAUSE = 'routly_test_822_pause_setting';
const TRIGGER = 'routly_test_822_setting';

async function waitForLock(query: string, mode: 'advisory' | 'organization') {
  await vi.waitFor(async () => {
    const [waiting] = await asOwner(() =>
      rowsOf<{ count: number }>(sql`
        select count(distinct pg_stat_activity.pid)::int as count from pg_stat_activity
        left join pg_locks on pg_locks.pid = pg_stat_activity.pid
        left join pg_class on pg_class.oid = pg_locks.relation
        where pg_stat_activity.wait_event_type = 'Lock' and pg_stat_activity.state = 'active'
          and pg_stat_activity.datname = current_database() and pg_stat_activity.query ~ ${query}
          and ${sql.raw(mode === 'advisory' ? "pg_stat_activity.wait_event = 'advisory'" : "pg_class.relname = 'organization'")}`),
    );
    expect(waiting?.count).toBe(1);
  });
}

/// An explicit database barrier holds the test trigger before its insert's foreign-key check. Its
/// transaction also holds only the advisory key, not a row in another organization's settings.
async function holdTrigger() {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  let locked = () => {};
  const acquired = new Promise<void>((done) => (locked = done));
  const done = db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(822)`);
    locked();
    await parked;
  });
  await acquired;
  return { release, done };
}

/// Drops test-only catalog objects even when an unfixed interleaving is detected as a deadlock.
async function removePause() {
  await asOwner(() => db.execute(sql.raw(`drop trigger if exists ${TRIGGER} on "setting"`)));
  await asOwner(() => db.execute(sql.raw(`drop function if exists ${PAUSE}()`)));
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

/// The exact deletion statements stop after its committed marker is ready but before COMMIT. The
/// writer can then wait on the organization's UPDATE lock and recheck liveness after it commits.
async function holdDeletion() {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  let marked = () => {};
  const acquired = new Promise<void>((done) => (marked = done));
  const done = withOrg(RACE_ORG, () =>
    db.transaction(async (tx) => {
      expect(await lockLiveOrganization(tx, 'update')).toBe(true);
      await tx
        .select({ value: setting.value })
        .from(setting)
        .where(eq(setting.key, 'installName'))
        .for('update');
      await acrossOrgs(() =>
        tx.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, RACE_ORG)),
      );
      marked();
      await parked;
    }),
  );
  await acquired;
  return { release, done };
}

async function cleanRace() {
  await acrossOrgs(() => db.delete(setting).where(eq(setting.orgId, RACE_ORG)));
  // Creating the organization also seeds its sensor templates. Keep its rows in this dedicated
  // organization, closed on teardown, rather than deleting shared defaults or requiring cascades.
  await acrossOrgs(() =>
    db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, RACE_ORG)),
  );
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
    const pause = await holdTrigger();
    let writing: ReturnType<typeof changeSettings> | undefined;
    let deleting: ReturnType<typeof softDeleteOrganization> | undefined;
    try {
      writing = withOrg(RACE_ORG, () => changeSettings({ fleetName: 'Depot' }));
      // The writer already holds live-organization KEY SHARE before any deletion starts.
      await waitForLock('insert into "setting"', 'advisory');
      deleting = withOrg(RACE_ORG, () => softDeleteOrganization(defaultInstallName));
      await waitForLock('for update', 'organization');
      pause.release();
      await pause.done;
      const [written, deleted] = await Promise.all([writing, deleting]);
      expect(written).toMatchObject({ changed: ['fleetName'], saved: { fleetName: 'Depot' } });
      expect(deleted).toEqual({ ok: true });
    } finally {
      pause.release();
      await pause.done;
    }
    await restoreOrganization(RACE_ORG);
    expect(await withOrg(RACE_ORG, () => readSettings())).toMatchObject({
      fleetName: 'Depot',
      installName: defaultInstallName,
    });
  },
);

pooled('a waiting settings write sees a concurrent deletion commit without writing', async () => {
  const deletion = await holdDeletion();
  let writing: ReturnType<typeof changeSettings> | undefined;
  try {
    writing = withOrg(RACE_ORG, () => changeSettings({ fleetName: 'Too late' }));
    await waitForLock('for key share', 'organization');
    deletion.release();
    await deletion.done;
    expect(await writing).toEqual({ error: 'organization is already deleted' });
    expect(
      await withOrg(RACE_ORG, () =>
        db.select({ key: setting.key, value: setting.value }).from(setting),
      ),
    ).toEqual([{ key: 'installName', value: defaultInstallName }]);
  } finally {
    deletion.release();
    await deletion.done;
    await writing?.catch(() => undefined);
  }
});
