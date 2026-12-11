// The smoke test: a real server on a demo fleet, driven through a real browser. Run on demand with
// `pnpm --filter @fleetsight-core/web e2e`; CI does not run it yet.
import { defineConfig, devices } from '@playwright/test';
import { OWNER } from './e2e/owner.ts';

const port = Number(process.env.E2E_PORT ?? 5199);
process.env.E2E_EMAIL = OWNER.email;
process.env.E2E_PASSWORD = OWNER.password;

export default defineConfig({
  testDir: 'e2e',
  // Not *.test.ts or *.spec.ts, which vitest would collect as its own.
  testMatch: '*.e2e.ts',
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  use: { baseURL: `http://localhost:${port}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'sh e2e/stand.sh',
    url: `http://localhost:${port}/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
