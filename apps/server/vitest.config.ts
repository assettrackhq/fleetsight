// FS_CONTRACT_CHECK turns on the drift check in `routes/drift.ts` for the whole suite, so every
// test that calls a route also holds that route to the contract. FS_INGEST_UNSIGNED lets the
// ingest tests post a batch without signing it, which an install with no secret otherwise refuses.
// vitest.setup.ts installs the ports each test file runs on.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    pool: 'threads',
    env: { FS_CONTRACT_CHECK: 'on', FS_INGEST_UNSIGNED: 'yes' },
    globalSetup: ['./vitest.tmpdir.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
