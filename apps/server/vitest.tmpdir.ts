// Gives the run one scratch folder as TMPDIR and removes it at the end, so the per-file
// mkdtempSync(tmpdir()) databases in the tests do not pile up in the system temp folder. It also
// migrates one database and leaves an uncompressed dump there with the migrations folder's stamp
// beside it, which every test file opens instead of migrating its own. Each file reads the whole
// dump into its own PGlite, and decompressing it there again cost more than the restore it saved.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrationsFolder, openDatabase } from './src/db/client.js';
import { dumpStampPath, migrationStamp } from './src/db/testDump.js';

export default async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'routly-tests-'));
  process.env.TMPDIR = root;
  process.env.FS_TEST_DUMP = join(root, 'migrated.tar');
  const database = await openDatabase({ url: '', dir: 'memory://', onError: () => {} });
  const dump = await database.dump?.('none');
  if (dump) {
    writeFileSync(process.env.FS_TEST_DUMP, Buffer.from(await dump.arrayBuffer()));
    writeFileSync(dumpStampPath(process.env.FS_TEST_DUMP), migrationStamp(migrationsFolder));
  }
  await database.close();
  return () => rmSync(root, { recursive: true, force: true });
}
