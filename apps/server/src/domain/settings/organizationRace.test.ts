// A first settings write and organization deletion need opposite row locks. The temporary trigger
// widens the window between the insert's BEFORE row work and its organization foreign-key check;
// it needs several connections, so set FS_TEST_DATABASE_URL to a disposable PostgreSQL database.
import { eq, inArray, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db, rowsOf } = await import('../../db/client.js');
const { asOwner } = await import('../../db/org.js');
const { ORG, organization, setting } = await import('../../db/schema.js');
const { deps } = await import('../../ports/index.js');
const {
  changeSettings,
  defaultInstallName,
  readSettings,
  restoreOrganization,
  softDeleteOrganization,
} = await import('./index.js');

const pooled = it.skipIf(deps().database.singleConnection);
const PAUSE = 'routly_test_822_pause_setting';
const TRIGGER = 'routly_test_822_setting';

/// Drops test-only catalog objects even when an unfixed interleaving is detected as a deadlock.
async function removePause() {
  await asOwner(() => db.execute(sql.raw(`drop trigger if exists ${TRIGGER} on "setting"`)));
  await asOwner(() => db.execute(sql.raw(`drop function if exists ${PAUSE}()`)));
}

/// A test trigger, never a production hook, holds the insert just before PostgreSQL's foreign-key
/// trigger asks for KEY SHARE on the organization. Deletion can then take UPDATE and wait on the
/// settings rows which the writer already holds.
async function pauseFirstFleetName() {
  await asOwner(() =>
    db.execute(
      sql.raw(`
      create function ${PAUSE}() returns trigger language plpgsql as $$
      begin
        perform pg_sleep(0.1);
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
      for each row when (new.key = 'fleetName')
      execute function ${PAUSE}()
    `),
    ),
  );
}

beforeEach(async () => {
  if ((await db.select().from(organization))[0]?.deletedAt) await restoreOrganization(ORG);
  await changeSettings({ installName: 'Routly Core' });
  await db.delete(setting).where(eq(setting.key, 'fleetName'));
});

afterEach(async () => {
  await removePause();
  await db.delete(setting).where(inArray(setting.key, ['fleetName', 'installName']));
  if ((await db.select().from(organization))[0]?.deletedAt) await restoreOrganization(ORG);
});

pooled(
  'a first settings write and deletion take the organization lock before settings',
  async () => {
    await pauseFirstFleetName();
    const writing = changeSettings({ fleetName: 'Depot' });
    const deleting = softDeleteOrganization(defaultInstallName);
    await vi.waitFor(async () => {
      const [waiting] = await asOwner(() =>
        rowsOf<{ count: number }>(sql`
        select count(*)::int as count from pg_stat_activity
        where wait_event_type = 'Lock' and datname = current_database()
          and query like 'select%from "%"%for update'`),
      );
      expect(waiting?.count).toBe(1);
    });
    const [written, deleted] = await Promise.all([writing, deleting]);
    expect(written).toMatchObject({ changed: ['fleetName'], saved: { fleetName: 'Depot' } });
    expect(deleted).toEqual({ ok: true });
    expect((await db.select().from(organization))[0]?.deletedAt).not.toBeNull();
    await restoreOrganization(ORG);
    expect(await readSettings()).toMatchObject({ fleetName: 'Depot', installName: 'Routly Core' });
  },
);

pooled(
  'a setting change refuses a deleted organization instead of locking and writing',
  async () => {
    expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
    expect(await changeSettings({ fleetName: 'Too late' })).toEqual({
      error: 'organization is already deleted',
    });
    expect(await readSettings()).toMatchObject({ fleetName: 'Routly Core' });
  },
);
