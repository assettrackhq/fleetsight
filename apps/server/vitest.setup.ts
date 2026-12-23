// Every test file gets its own ports before its first import runs: a fresh in-memory database, its
// own state and a scratch media folder. A test that needs to know where files land installs its own
// `diskMedia` over this one.
//
// Tests always run against in-memory PGlite. FS_DATABASE_URL is deliberately ignored here: it
// points at the developer's own server database, and a test suite that inherited it would migrate
// and wipe that database. To run the suite against a real Postgres, set FS_TEST_DATABASE_URL to a
// disposable database; the run says so on stderr so nobody does it by accident.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './src/db/client.js';
import { ORG } from './src/db/schema.js';
import { diskMedia } from './src/ports/disk.js';
import { install } from './src/ports/index.js';
import { memoryState } from './src/ports/memory.js';
import { timerJobs } from './src/ports/timers.js';

const jobs = timerJobs(() => {});
/// The route asks for this job by name. Its module is imported on the first run and not here,
/// because importing it would read config before the tests that set their own environment.
jobs.add({
  name: 'intake',
  every: 60_000,
  run: async () => {
    const { eachOrg } = await import('./src/domain/core/index.js');
    const { drainQueue } = await import('./src/domain/ingest/queue.js');
    await eachOrg(() => drainQueue());
  },
});

// An inherited FS_DATABASE_URL points at the developer's server; clearing it keeps every import of
// config after this point from opening that database.
delete process.env.FS_DATABASE_URL;
const testUrl = process.env.FS_TEST_DATABASE_URL ?? '';
if (testUrl) console.error(`server tests run against FS_TEST_DATABASE_URL (${testUrl})`);

install({
  database: await openDatabase({
    url: testUrl,
    dir: 'memory://',
    from: new Blob([readFileSync(process.env.FS_TEST_DUMP ?? '')]),
    onError: () => {},
  }),
  state: memoryState(),
  jobs,
  media: diskMedia(mkdtempSync(join(tmpdir(), 'routly-media-'))),
  org: ORG,
});
