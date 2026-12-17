// The console end to end: a real server on a demo fleet, driven through a real browser. Run with
// `pnpm --filter @fleetsight/web e2e`; CI runs it in the `e2e` job.
import { defineConfig, devices } from '@playwright/test';
import { OWNER, SIGNED_IN } from './e2e/owner.ts';

const port = Number(process.env.E2E_PORT ?? 5199);
const ci = Boolean(process.env.CI);
process.env.E2E_EMAIL = OWNER.email;
process.env.E2E_PASSWORD = OWNER.password;

export default defineConfig({
  testDir: 'e2e',
  // Every test leaves the others' rows alone, so they share one stand and run side by side.
  fullyParallel: true,
  forbidOnly: ci,
  // One retry on CI, so a test that fails only under load does not stop a merge; the run still
  // lists it as flaky, and a test that fails twice fails the run.
  retries: ci ? 1 : 0,
  // One per core of the CI runner; the default is half the cores.
  workers: ci ? 4 : undefined,
  reporter: ci ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    // Not *.test.ts or *.spec.ts, which vitest would collect as its own.
    { name: 'setup', testMatch: 'auth.setup.ts' },
    {
      name: 'console',
      testMatch: '*.e2e.ts',
      dependencies: ['setup'],
      use: { storageState: SIGNED_IN },
    },
  ],
  webServer: {
    command: 'sh e2e/stand.sh',
    url: `http://localhost:${port}/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
