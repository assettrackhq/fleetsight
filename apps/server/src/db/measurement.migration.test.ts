// A database migrated up to 0045 already holds people and an organisation distance setting when
// 0046 moves that choice to each person and drops the setting. Run on a bare PGlite, whose session
// user is the owner the migrator runs as, so the migration's own SET LOCAL ROLE is what lets it
// see the rows.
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

describe('migration 0046', () => {
  it('gives miles readers their measurement and drops every organisation distance setting', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(45) });
      await client.exec(`
        insert into organization (id, name) values ('a', 'A'), ('b', 'B');
        insert into "user" (org_id, id, email, name, password_hash) values
          ('a', 'ada', 'ada@x', 'Ada', 'h'), ('a', 'alan', 'alan@x', 'Alan', 'h'),
          ('b', 'plato', 'plato@x', 'Plato', 'h');
        insert into setting (org_id, key, value) values
          ('a', 'distance', '"mi"'), ('b', 'distance', '"km"'), ('a', 'timezone', '"UTC"');
      `);
      await migrate(db, { migrationsFolder: folder });

      const people = await client.query<{
        id: string;
        measurement: Record<string, string> | null;
      }>('select id, measurement from "user" order by id');
      expect(people.rows).toEqual([
        {
          id: 'ada',
          measurement: { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' },
        },
        {
          id: 'alan',
          measurement: { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' },
        },
        { id: 'plato', measurement: null },
      ]);

      const settings = await client.query<{ key: string }>(
        "select key from setting where key = 'distance'",
      );
      expect(settings.rows).toEqual([]);
      const kept = await client.query<{ key: string }>(
        "select key from setting where key = 'timezone'",
      );
      expect(kept.rows).toEqual([{ key: 'timezone' }]);
    } finally {
      await client.close();
    }
  }, 60_000);
});
