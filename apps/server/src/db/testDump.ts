// The test suite's shared database dump: global setup migrates one database, dumps it uncompressed
// and stamps it with the migrations folder, and each test file opens its own in-memory PGlite from
// it. Global setup runs once per Vitest process, so during `vitest --watch` a migration added or
// edited after it started leaves the dump behind; the stamp makes that visible on every open.
import { createHash } from 'node:crypto';
import { openAsBlob, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type Database, migrationsFolder, openDatabase } from './client.js';

/// Fingerprint of a migrations folder: each file's relative path and content, sorted and hashed,
/// so an added, removed or edited migration changes it.
export function migrationStamp(folder: string): string {
  const lines: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const content = createHash('sha256').update(readFileSync(full)).digest('hex');
        lines.push(`${relative(folder, full)}:${content}`);
      }
    }
  };
  walk(folder);
  const hash = createHash('sha256');
  for (const line of lines.sort()) hash.update(`${line}\n`);
  return hash.digest('hex');
}

/// Where the stamp sits beside the dump.
export const dumpStampPath = (dumpPath: string) => `${dumpPath}.stamp`;

/// The stamp beside the dump, or none when it is missing or unreadable.
function stampOf(dumpPath: string): string | undefined {
  try {
    return readFileSync(dumpStampPath(dumpPath), 'utf8').trim();
  } catch {
    return undefined;
  }
}

/// Opens the suite's database. The dump is used only when its stamp matches the migrations folder
/// now. Otherwise a fresh database is migrated from zero, because the migrator does not replay SQL
/// changed inside a migration the dump already recorded; rebuilding costs more only after a
/// migration was added or edited, as during a watch run.
export async function openDumpDatabase({
  url,
  dumpPath,
  folder = migrationsFolder,
}: {
  url: string;
  dumpPath: string;
  folder?: string;
}): Promise<Database> {
  /// No dump means the run has no migrated database to share; failing here is louder than
  /// migrating a fresh one per test file. A run against FS_TEST_DATABASE_URL needs no dump.
  if (!dumpPath && !url)
    throw new Error('openDumpDatabase needs a dump path; FS_TEST_DUMP is unset');
  const stamp = stampOf(dumpPath);
  if (stamp !== undefined && stamp === migrationStamp(folder)) {
    return await openDatabase({
      url,
      dir: 'memory://',
      migrations: folder,
      from: await openAsBlob(dumpPath),
      onError: () => {},
    });
  }
  return await openDatabase({ url, dir: 'memory://', migrations: folder, onError: () => {} });
}
