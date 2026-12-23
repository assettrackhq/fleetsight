import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { migrationsFolder } from './client.js';
import { dumpStampPath, migrationStamp, openDumpDatabase } from './testDump.js';

async function withDir(work: (root: string) => Promise<void> | void) {
  const root = mkdtempSync(join(tmpdir(), 'routly-stamp-'));
  try {
    await work(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('stamps the migrations folder by name, size and time, in sorted order', () =>
  withDir((root) => {
    const a = join(root, 'a');
    const b = join(root, 'b');
    for (const dir of [a, b]) {
      mkdirSync(join(dir, 'meta'), { recursive: true });
      writeFileSync(join(dir, 'meta', 'journal.json'), '{}');
    }
    writeFileSync(join(a, '0001_one.sql'), 'select 1;');
    writeFileSync(join(b, '0001_one.sql'), 'select 1;');
    const when = new Date('2026-01-01T00:00:00Z');
    for (const dir of [a, b]) {
      for (const file of ['0001_one.sql', join('meta', 'journal.json')]) {
        utimesSync(join(dir, file), when, when);
      }
    }
    expect(migrationStamp(a)).toBe(migrationStamp(b));

    /// A migration added after the dump changes the stamp.
    writeFileSync(join(a, '0002_two.sql'), 'select 2;');
    expect(migrationStamp(a)).not.toBe(migrationStamp(b));

    /// So does an edit to one that is already there.
    const edited = migrationStamp(a);
    writeFileSync(join(a, '0002_two.sql'), 'select 22;');
    expect(migrationStamp(a)).not.toBe(edited);
  }));

it(
  'migrates a dump whose stamp no longer matches the folder, and trusts one that does',
  () =>
    withDir(async (root) => {
      const dumpPath = join(root, 'empty.tar');
      const empty = new PGlite('memory://');
      await empty.waitReady;
      writeFileSync(dumpPath, Buffer.from(await (await empty.dumpDataDir('none')).arrayBuffer()));
      await empty.close();

      /// A dump from before the first migration has neither the role the client scopes queries with
      /// nor any table. Under an older stamp the opener runs the migrator, so both are there.
      writeFileSync(dumpStampPath(dumpPath), 'an older migrations folder');
      const stale = await openDumpDatabase({ url: '', dumpPath });
      try {
        const { rows } = await stale.raw(`select to_regclass('public.saved_report')::text as name`);
        expect(rows).toEqual([{ name: 'saved_report' }]);
      } finally {
        await stale.close();
      }

      /// Under the folder's own stamp the dump is trusted as migrated, so the migrator does not run
      /// and the role it would create is still missing.
      writeFileSync(dumpStampPath(dumpPath), migrationStamp(migrationsFolder));
      const current = await openDumpDatabase({ url: '', dumpPath });
      try {
        await expect(
          current.raw(`select to_regclass('public.saved_report')::text as name`),
        ).rejects.toThrow(/fs_app/);
      } finally {
        await current.close();
      }
    }),
  60_000,
);
