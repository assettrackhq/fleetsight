// A database migrated up to 0039 already holds people and keys when 0040 splits names and revokes
// every key that has no owner. Run on a bare PGlite, whose session user is the owner the migrator
// runs as, so the migration's own SET LOCAL ROLE is what lets it see the rows.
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
  const dir = mkdtempSync(join(tmpdir(), 'fleetsight-migrations-'));
  mkdirSync(join(dir, 'meta'));
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.idx <= last);
  for (const e of journal.entries) cpSync(join(folder, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

describe('migration 0040', () => {
  it('splits names, revokes every ownerless key and audits it once per organisation', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(39) });
      await client.exec(`
        insert into organization (id, name) values ('a', 'A'), ('b', 'B');
        insert into "user" (org_id, id, email, name, password_hash) values
          ('a', 'ada', 'ada@x', 'Ada King Lovelace', 'h'), ('b', 'plato', 'plato@x', 'Plato', 'h');
        insert into api_key (org_id, id, name, prefix, hash, actions, revoked_at) values
          ('a', 'k1', 'one', 'fsk_1', 'h1', '[]', null),
          ('a', 'k2', 'two', 'fsk_2', 'h2', '[]', null),
          ('b', 'k3', 'three', 'fsk_3', 'h3', '[]', null),
          ('a', 'k4', 'old', 'fsk_4', 'h4', '[]', '2020-01-01T00:00:00Z');
      `);
      await migrate(db, { migrationsFolder: folder });

      const people = await client.query('select id, first_name, last_name from "user" order by id');
      expect(people.rows).toEqual([
        { id: 'ada', first_name: 'Ada', last_name: 'King Lovelace' },
        { id: 'plato', first_name: 'Plato', last_name: '' },
      ]);

      const keys = await client.query<{ id: string; revoked_at: Date | null }>(
        'select id, revoked_at from api_key order by id',
      );
      expect(keys.rows.every((k) => k.revoked_at !== null)).toBe(true);
      expect(keys.rows.find((k) => k.id === 'k4')?.revoked_at?.toISOString()).toBe(
        '2020-01-01T00:00:00.000Z',
      );

      const audit = await client.query(
        `select org_id, actor_name, target, detail from audit where action = 'keys.revoke' order by org_id`,
      );
      expect(audit.rows).toEqual([
        {
          org_id: 'a',
          actor_name: 'migration',
          target: '',
          detail: { revoked: 2, reason: 'no owner' },
        },
        {
          org_id: 'b',
          actor_name: 'migration',
          target: '',
          detail: { revoked: 1, reason: 'no owner' },
        },
      ]);

      const index = await client.query("select to_regclass('api_key_owner') as i");
      expect(index.rows).toEqual([{ i: 'api_key_owner' }]);
    } finally {
      await client.close();
    }
  }, 60_000);
});
