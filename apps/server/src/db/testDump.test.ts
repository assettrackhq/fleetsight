import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { migrationsFolder, openDatabase } from './client.js';
import { dumpStampPath, migrationStamp, openDumpDatabase } from './testDump.js';

async function withDir(work: (root: string) => Promise<void> | void) {
  const root = mkdtempSync(join(tmpdir(), 'routly-stamp-'));
  try {
    await work(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('stamps the migrations folder by path and content, in sorted order', () =>
  withDir((root) => {
    const a = join(root, 'a');
    const b = join(root, 'b');
    for (const dir of [a, b]) {
      mkdirSync(join(dir, 'meta'), { recursive: true });
      writeFileSync(join(dir, 'meta', 'journal.json'), '{}');
      writeFileSync(join(dir, '0001_one.sql'), 'select 1;');
    }
    /// When a file was written does not matter; what it holds does.
    const when = new Date('2026-01-01T00:00:00Z');
    utimesSync(join(a, '0001_one.sql'), when, when);
    expect(migrationStamp(a)).toBe(migrationStamp(b));

    /// A migration added after the dump changes the stamp.
    writeFileSync(join(a, '0002_two.sql'), 'select 2;');
    expect(migrationStamp(a)).not.toBe(migrationStamp(b));

    /// So does an edit of the same size to one that is already there.
    const edited = migrationStamp(a);
    writeFileSync(join(a, '0002_two.sql'), 'select 3;');
    expect(migrationStamp(a)).not.toBe(edited);
  }));

it('refuses an empty dump path instead of silently migrating each file', async () => {
  await expect(openDumpDatabase({ url: '', dumpPath: '' })).rejects.toThrow(/dump path/);
});

it(
  'reuses a dump whose stamp matches, and migrates from zero when it is missing or stale',
  () =>
    withDir(async (root) => {
      const dumpPath = join(root, 'migrated.tar');
      /// No stamp yet: the opener ignores the dump and migrates a fresh database from zero.
      const migrated = await openDumpDatabase({ url: '', dumpPath });
      const probe = `insert into saved_report (org_id, id, name, query, created_by_name)
        values ('routly-core', 'probe', 'Probe', '{}'::jsonb, 'Routly')`;
      await migrated.raw(probe);
      const dump = await migrated.dump!('none');
      writeFileSync(dumpPath, Buffer.from(await dump.arrayBuffer()));
      await migrated.close();

      writeFileSync(dumpStampPath(dumpPath), migrationStamp(migrationsFolder));
      const reused = await openDumpDatabase({ url: '', dumpPath });
      try {
        const { rows } = await reused.raw(`select id from saved_report where id = 'probe'`);
        expect(rows).toEqual([{ id: 'probe' }]);
      } finally {
        await reused.close();
      }

      /// A stale stamp, a missing one and an unreadable one all open a fresh database: the probe
      /// row is gone because the dump was not used, and the migrations have still run.
      const openFresh = async () => {
        const fresh = await openDumpDatabase({ url: '', dumpPath });
        try {
          const { rows } = await fresh.raw(
            `select to_regclass('public.saved_report')::text as name,
              (select count(*) from saved_report where id = 'probe')::int as probes`,
          );
          expect(rows).toEqual([{ name: 'saved_report', probes: 0 }]);
        } finally {
          await fresh.close();
        }
      };
      writeFileSync(dumpStampPath(dumpPath), 'an older migrations folder');
      await openFresh();
      rmSync(dumpStampPath(dumpPath));
      await openFresh();
      mkdirSync(dumpStampPath(dumpPath));
      await openFresh();
    }),
  120_000,
);

it(
  'rebuilds from zero when a migration already in the dump was edited',
  () =>
    withDir(async (root) => {
      const dumpPath = join(root, 'migrated.tar');
      const source = await openDatabase({ url: '', dir: 'memory://', onError: () => {} });
      const dump = await source.dump!('none');
      writeFileSync(dumpPath, Buffer.from(await dump.arrayBuffer()));
      await source.close();
      writeFileSync(dumpStampPath(dumpPath), migrationStamp(migrationsFolder));

      /// The dump records 0000 as applied, so a mismatched open would not run an edit to it. The
      /// edit changes the stamp, and the fresh database built from the edited folder carries it.
      const edited = join(root, 'edited');
      cpSync(migrationsFolder, edited, { recursive: true });
      appendFileSync(
        join(edited, '0000_init.sql'),
        '--> statement-breakpoint\nCREATE TABLE "edited_probe" ("id" integer PRIMARY KEY);\n',
      );
      const rebuilt = await openDumpDatabase({ url: '', dumpPath, folder: edited });
      try {
        const { rows } = await rebuilt.raw(
          `select to_regclass('public.edited_probe')::text as edited,
            to_regclass('public.saved_report')::text as report`,
        );
        expect(rows).toEqual([{ edited: 'edited_probe', report: 'saved_report' }]);
      } finally {
        await rebuilt.close();
      }
    }),
  120_000,
);
