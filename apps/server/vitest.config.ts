// FS_CONTRACT_CHECK turns on the drift check in `routes/drift.ts` for the whole suite, so every
// test that calls a route also holds that route to the contract. FS_INGEST_UNSIGNED lets the
// ingest tests post a batch without signing it, which an install with no secret otherwise refuses.
// vitest.setup.ts installs the ports each test file runs on.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    pool: 'threads',
    // A real PostgreSQL database is shared by every file; PGlite gives each file its own database.
    fileParallelism: !process.env.FS_TEST_DATABASE_URL,
    // FS_DATABASE_URL is blanked in the worker whatever the shell inherited; vitest.setup.ts
    // reads the explicit opt-in FS_TEST_DATABASE_URL instead.
    env: { FS_CONTRACT_CHECK: 'on', FS_INGEST_UNSIGNED: 'yes', FS_DATABASE_URL: '' },
    globalSetup: ['./vitest.tmpdir.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
