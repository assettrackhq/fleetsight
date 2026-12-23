// An install older than routly_app ran its migrations as the superuser, so they attached their
// default privileges to that login. The suite's shared database was migrated the same way. When
// postgres-init.sh moves the objects to routly_app, a later migration creates its table as
// routly_app; that table must still be reachable by fs_app and fs_system. The helper's SQL runs
// as PGlite's superuser, as the deployment runs it from the postgres container.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const script = readFileSync(
  new URL('../../../../deploy/postgres-init.sh', import.meta.url),
  'utf8',
);
const sql = /<<'SQL'\n([\s\S]*?)\nSQL\n/.exec(script)?.[1];

it('lets a migration add a table and sequence on a cluster upgraded from the old owner', async () => {
  expect(sql).toBeDefined();
  const client = new PGlite('memory://', {
    loadDataDir: new Blob([readFileSync(process.env.FS_TEST_DUMP ?? '')]),
  });
  try {
    const helper = sql!
      .replaceAll(":'app_password'", "'test-password'")
      .replaceAll(':"DBNAME"', '"postgres"');
    await client.exec(helper);
    await client.exec(helper);

    await client.exec('set role routly_app');
    await client.exec('create table upgraded_probe (id serial primary key, name text not null)');
    await client.exec('reset role');

    for (const role of ['fs_app', 'fs_system']) {
      const [granted] = (
        await client.query<{ table: boolean; sequence: boolean }>(
          `select has_table_privilege($1, 'upgraded_probe', 'select,insert,update,delete') as "table",
            has_sequence_privilege($1, 'upgraded_probe_id_seq', 'usage,select') as sequence`,
          [role],
        )
      ).rows;
      expect(granted).toEqual({ table: true, sequence: true });

      await client.exec(`set role ${role}`);
      await client.exec(`insert into upgraded_probe (name) values ('${role}')`);
      const rows = await client.query('select name from upgraded_probe order by name');
      expect(rows.rows).toEqual(
        (role === 'fs_app' ? ['fs_app'] : ['fs_app', 'fs_system']).map((name) => ({ name })),
      );
      await client.exec('reset role');
    }
  } finally {
    await client.close();
  }
}, 30_000);
