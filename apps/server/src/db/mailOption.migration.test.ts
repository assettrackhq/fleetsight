// A database migrated up to 0047 holds people who chose how the install mails them, one of them in
// the trash, when 0048 takes that choice away. The migrator runs as an owner that is no superuser, as
// in production, so row level security holds it and the migration's own SET LOCAL ROLE is what lets
// it see the rows.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it } from 'vitest';

const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/// A copy of the migrations folder that stops after the migration with index `last`.
function upTo(last: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'routly-migrations-'));
  mkdirSync(join(dir, 'meta'));
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.idx <= last);
  for (const e of journal.entries) cpSync(join(folder, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

const wants = {
  desktop: false,
  atLeast: 4,
  types: ['rollover'],
  groups: ['g1'],
  quiet: { from: '22:00', to: '07:00', zone: 'Europe/Warsaw', letCritical: true },
  mutes: [{ unitId: 'v1', type: null, until: null }],
};

describe('migration 0048', () => {
  it('takes only the mail choice from stored preferences, and both letter cursors', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(47) });
      await client.exec(`insert into organization (id, name) values ('a', 'A'), ('b', 'B')`);
      const person = (org: string, id: string, notifying: unknown) =>
        client.query(
          `insert into "user" (org_id, id, email, password_hash, notifying, alerted_up_to)
           values ($1, $2, $2 || '@x', 'h', $3::jsonb, now())`,
          [org, id, notifying === null ? null : JSON.stringify(notifying)],
        );
      await person('a', 'ada', { ...wants, mail: 'urgent' });
      await person('a', 'alan', null);
      await person('b', 'plato', { mail: 'off' });
      await person('b', 'zeno', wants);
      const binned = (id: string, notifying: unknown) =>
        client.query(
          `insert into trash (org_id, id, kind, record_id, rows, purge_after)
           values ('a', $1, 'person', $1, $2::jsonb, now())`,
          [id, JSON.stringify({ user: [{ id, notifying }], layout: [{ id: 'l1' }] })],
        );
      await binned('gone', { ...wants, mail: 'digest' });
      await binned('plain', null);

      /// The rows above are written as PGlite's own superuser, which no policy binds.
      await client.exec(`
        create role held_owner nosuperuser;
        grant fs_system to held_owner with inherit false, set true;
        grant usage, create on schema public, drizzle to held_owner;
        grant all on all tables in schema drizzle to held_owner;
        grant all on all sequences in schema drizzle to held_owner;
        grant create on database postgres to held_owner;
        alter table "user" owner to held_owner;
        alter table trash owner to held_owner;
        set session authorization held_owner;
      `);
      const seen = await client.query('select id from "user" union all select id from trash');
      expect(seen.rows).toEqual([]);
      await migrate(db, { migrationsFolder: upTo(48) });
      await client.exec('set role fs_system');

      const people = await client.query('select id, notifying from "user" order by id');
      expect(people.rows).toEqual([
        { id: 'ada', notifying: wants },
        { id: 'alan', notifying: null },
        { id: 'plato', notifying: {} },
        { id: 'zeno', notifying: wants },
      ]);
      const trash = await client.query('select id, rows from trash order by id');
      expect(trash.rows).toEqual([
        { id: 'gone', rows: { user: [{ id: 'gone', notifying: wants }], layout: [{ id: 'l1' }] } },
        { id: 'plain', rows: { user: [{ id: 'plain', notifying: null }], layout: [{ id: 'l1' }] } },
      ]);
      const cursors = await client.query(
        `select attname from pg_attribute
         where attrelid = '"user"'::regclass and attname like '%up_to' and not attisdropped`,
      );
      expect(cursors.rows).toEqual([]);
    } finally {
      await client.close();
    }
  }, 60_000);
});
