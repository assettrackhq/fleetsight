// An install older than routly_app ran its migrations as the superuser, so they attached their
// default privileges to that login. The suite's shared database was migrated the same way. When
// postgres-init.sh moves the objects to routly_app, a later migration creates its table as
// routly_app; that table must still be reachable by fs_app and fs_system. The helper's SQL runs
// as PGlite's superuser, as the deployment runs it from the postgres container.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const path = fileURLToPath(new URL('../../../../deploy/postgres-init.sh', import.meta.url));
const script = readFileSync(path, 'utf8');
const sql = /<<'SQL'\n([\s\S]*?)\nSQL\n/.exec(script)?.[1];

it('lets a migration add a table and sequence on a cluster upgraded from the old owner', async () => {
  expect(sql).toBeDefined();
  const client = new PGlite('memory://', {
    loadDataDir: new Blob([readFileSync(process.env.FS_TEST_DUMP ?? '')]),
  });
  try {
    const helper = sql!
      .replace(/^\\getenv .*$/m, '')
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

it('gives psql its settings by name and lets it read the password itself', () => {
  const dir = mkdtempSync(join(tmpdir(), 'routly-psql-'));
  try {
    writeFileSync(join(dir, 'psql'), '#!/bin/sh\necho "$@"\ncat\n', { mode: 0o755 });
    const { status, stdout } = spawnSync('sh', [path], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        POSTGRES_USER: 'routly',
        POSTGRES_DB: 'routly',
        FS_DB_APP_PASSWORD: 'test-password',
      },
      encoding: 'utf8',
    });
    expect(status).toBe(0);
    expect(stdout).toContain('\\getenv app_password FS_DB_APP_PASSWORD\n');
    expect(stdout).not.toContain('test-password');
    const first = stdout.search(/^(DO|ALTER|CREATE) /m);
    for (const setting of [
      "SET log_statement = 'none';",
      "SET log_min_error_statement = 'panic';",
      'SET log_min_duration_statement = -1;',
      'SET log_min_duration_sample = -1;',
      'SET log_transaction_sample_rate = 0;',
      'SET track_activities = off;',
    ]) {
      expect(stdout.slice(0, first)).toContain(setting);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
