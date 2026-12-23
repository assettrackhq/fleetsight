// The test suite's shared database dump: global setup migrates one database, dumps it uncompressed
// and stamps it with the migrations folder, and each test file opens its own in-memory PGlite from
// it. Global setup runs once per Vitest process, so during `vitest --watch` a migration added or
// edited after it started leaves the dump behind; the stamp makes that visible on every open.
import { createHash } from 'node:crypto';
import { openAsBlob, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type Database, migrationsFolder, openDatabase } from './client.js';

/// Fingerprint of a migrations folder: each file's relative path, size and modification time,
/// sorted and hashed, so an added, removed or edited migration changes it.
export function migrationStamp(folder: string): string {
  const lines: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const { size, mtimeMs } = statSync(full);
        lines.push(`${relative(folder, full)}:${size}:${mtimeMs}`);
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

/// Opens the suite's database from the dump at `dumpPath`. The dump counts as migrated only when
/// its stamp matches the migrations folder now; otherwise the migrator applies what it is missing.
export async function openDumpDatabase({
  url,
  dumpPath,
}: {
  url: string;
  dumpPath: string;
}): Promise<Database> {
  const stamp = readFileSync(dumpStampPath(dumpPath), 'utf8').trim();
  const database = await openDatabase({
    url,
    dir: 'memory://',
    from: await openAsBlob(dumpPath),
    onError: () => {},
  });
  if (stamp !== migrationStamp(migrationsFolder)) await database.migrate();
  return database;
}
