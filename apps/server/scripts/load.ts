// A repeatable load over ingest and the heaviest reads, measured on Postgres when FS_DATABASE_URL
// is set and on PGlite in memory otherwise. Run by hand against an empty database, never in CI:
//   pnpm --filter @routly/server load -- --units 12 --days 30 --batches 120 --per 100
// The exact Postgres command and the baseline this default reproduces are in docs/performance.md.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatResult } from './load/format.js';
import { parseOptions } from './load/options.js';

const options = parseOptions(process.argv.slice(2));

/// Clips the seed writes go to a scratch directory removed on the way out; the load leaves no
/// files in the repository.
const media = mkdtempSync(join(tmpdir(), 'routly-load-'));
process.env.FS_MEDIA_DIR = media;
/// The disk store is the only media port the load may use: an ambient bucket would upload the
/// seeded clips to S3 and reach the network. `mediaFromEnv()` reads this at import below.
process.env.FS_S3_BUCKET = '';
/// No geocoder or VIN decoder calls: the load must not depend on the network.
process.env.FS_GEOCODER_URL = '';
process.env.FS_VIN_DECODER_URL = '';
if (!process.env.FS_DATABASE_URL?.trim()) process.env.FS_DATABASE_DIR = 'memory://';

let code = 0;
try {
  const { runLoad } = await import('./load/run.js');
  const report = (text: string): void => {
    if (!options.json) process.stderr.write(`${text}\n`);
  };
  const result = await runLoad(options, report);
  if (options.json) console.log(JSON.stringify(result));
  else console.log(formatResult(result));
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  code = 1;
} finally {
  rmSync(media, { recursive: true, force: true });
}
process.exit(code);
