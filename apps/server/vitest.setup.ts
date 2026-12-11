// Every test file gets its own ports before its first import runs: a fresh in-memory database, its
// own state and a scratch media folder. A test that needs to know where files land installs its own
// `diskMedia` over this one.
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

install({
  database: await openDatabase({
    url: process.env.FS_DATABASE_URL ?? '',
    dir: 'memory://',
    from: new Blob([readFileSync(process.env.FS_TEST_DUMP ?? '')]),
    onError: () => {},
  }),
  state: memoryState(),
  jobs,
  media: diskMedia(mkdtempSync(join(tmpdir(), 'fleetsight-media-'))),
  org: ORG,
});
