// An existing installation keeps every person's inherited day until they choose their own zone.
// This uses the migration suite's isolated database and a non-superuser owner, not the app fixture.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';

const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));
function through(before?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'routly-personal-zone-'));
  mkdirSync(join(dir, 'meta'));
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  const { entries } = journal;
  const wanted =
    before === undefined ? entries.length : entries.findIndex((row) => row.idx === Number(before));
  if (wanted < 0) throw new Error(`Missing migration ${before}`);
  journal.entries = entries.slice(0, wanted);
  for (const entry of journal.entries) {
    cpSync(join(folder, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`));
  }
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

it('adds a nullable personal zone and can only be applied once', async () => {
  const client = new PGlite();
  try {
    const database = drizzle(client);
    await migrate(database, { migrationsFolder: through('0064') });
    const policiesBefore = await client.query<{ policyname: string; cmd: string; rule: string }>(
      `select policyname,cmd,qual || ' / ' || with_check as rule from pg_policies
       where schemaname='public' and tablename='user' and policyname in ('org','system') order by policyname`,
    );
    await client.exec(`
      insert into organization (id,name) values ('a', 'A'), ('b','B');
      insert into "user" (org_id,id,email,password_hash)
        values ('a','ada','ada@example.test','h'), ('b','bob','bob@example.test','h');
      create role held_owner nosuperuser;
      grant fs_system to held_owner with inherit false, set true;
      grant usage, create on schema public, drizzle to held_owner;
      grant usage on schema app to held_owner;
      grant all on all tables in schema drizzle to held_owner;
      grant all on all sequences in schema drizzle to held_owner;
      grant create on database postgres to held_owner;
      -- The new member foreign key needs REFERENCES on a table this restricted migrator does not own.
      grant references on driver to held_owner;
      alter table "user" owner to held_owner;
      alter table organization owner to held_owner;
      -- 0067 replaces an index of event, which only the table's owner may.
      alter table event owner to held_owner;
      -- 0068 adds report provenance to sensor_change under the production owner's authority.
      alter table sensor_change owner to held_owner;
      -- 0070 lets a command wait without a date.
      alter table unit_command owner to held_owner;
      set session authorization held_owner;
    `);
    const before = await client.query<{ id: number }>(
      'select id from drizzle.__drizzle_migrations',
    );
    await migrate(database, { migrationsFolder: through() });
    // 0064 adds the reader zone; Clock alerts' 0065, driver groups' 0066, the open-task
    // index's 0067, sensor provenance's 0068/0069 and the command queue's 0070 follow it.
    expect((await client.query('select id from drizzle.__drizzle_migrations')).rows).toHaveLength(
      before.rows.length + 7,
    );
    await migrate(database, { migrationsFolder: through() });
    expect((await client.query('select id from drizzle.__drizzle_migrations')).rows).toHaveLength(
      before.rows.length + 7,
    );
    await client.exec('set role fs_system');
    expect((await client.query('select id, timezone from "user" order by id')).rows).toEqual([
      { id: 'ada', timezone: null },
      { id: 'bob', timezone: null },
    ]);
    const column = await client.query<{ is_nullable: string; column_default: string | null }>(
      `select is_nullable,column_default from information_schema.columns
       where table_schema='public' and table_name='user' and column_name='timezone'`,
    );
    expect(column.rows).toEqual([{ is_nullable: 'YES', column_default: null }]);
    const policies = await client.query(
      `select policyname,cmd,qual || ' / ' || with_check as rule from pg_policies
       where schemaname='public' and tablename='user' and policyname in ('org','system') order by policyname`,
    );
    // The migration adds no policy: the exact stored RLS predicates and flags survive unchanged.
    expect(policies.rows).toEqual(policiesBefore.rows);
    expect(
      (
        await client.query(
          `select relrowsecurity,relforcerowsecurity from pg_class
         where relnamespace='public'::regnamespace and relname='user'`,
        )
      ).rows,
    ).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  } finally {
    await client.close();
  }
}, 60_000);
