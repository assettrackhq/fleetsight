// The console end to end: a real server on a demo fleet, driven through a real browser. Run with
// `pnpm --filter @routly/web e2e`; CI runs it in the `e2e` job.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { OWNER, SIGNED_IN } from './e2e/owner.ts';

// One port for the stand and the browser; when nobody named one, a free port so parallel runs and
// a dev server on 5199 do not meet.
const port = Number(
  process.env.E2E_PORT ??
    execFileSync('node', [fileURLToPath(new URL('e2e/port.mjs', import.meta.url))])
      .toString()
      .trim(),
);
process.env.E2E_PORT = String(port);
const ci = Boolean(process.env.CI);
// Baselines are the CI runner's rendering, which another machine does not reproduce to the pixel.
const screens = ci || Boolean(process.env.E2E_SCREENS);
const demoUrl = `http://localhost:${port + 1}`;
const demoDir = 'node_modules/.cache/demo-console';
const reportEvidence = Boolean(process.env.FS_REPORT_SCHEDULE_EVIDENCE);
process.env.FS_REPORT_SCHEDULE_API = 'http://localhost:5181';
process.env.E2E_EMAIL = OWNER.email;
process.env.E2E_PASSWORD = OWNER.password;

export default defineConfig({
  testDir: 'e2e',
  // A later ordinary browser run clears its sibling output path, not these kept visual proofs.
  outputDir: reportEvidence ? 'test-results/report-schedule-evidence' : 'test-results',
  // Every test leaves the others' rows alone, so they share one stand and run side by side.
  fullyParallel: true,
  forbidOnly: ci,
  // One retry on CI, so a test that fails only under load does not stop a merge; the run still
  // lists it as flaky, and a test that fails twice fails the run.
  retries: ci ? 1 : 0,
  reporter: ci ? [['github'], ['list']] : 'list',
  // On CI a missing baseline fails the run: a written one is a pass, and nobody has looked at it.
  updateSnapshots: ci ? 'none' : 'missing',
  snapshotPathTemplate: '{testDir}/baselines/{arg}{ext}',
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
      testIgnore: ['screens.e2e.ts', 'reportSchedules.e2e.ts'],
      dependencies: ['setup'],
      use: { storageState: SIGNED_IN },
    },
    ...(screens
      ? [
          {
            name: 'screens',
            testMatch: 'screens.e2e.ts',
            use: { baseURL: demoUrl, locale: 'en-US', timezoneId: 'UTC' },
          },
        ]
      : []),
    ...(reportEvidence
      ? [
          {
            name: 'schedule-setup',
            testMatch: 'reportSchedules.setup.ts',
          },
          {
            name: 'report-schedule-evidence',
            testMatch: 'reportSchedules.e2e.ts',
            dependencies: ['schedule-setup'],
            use: {
              baseURL: `http://localhost:${port}`,
              storageState: 'test-results/.auth/schedule-owner.json',
            },
          },
        ]
      : []),
  ],
  // Started one after another, so the two builds do not compile the messages over each other.
  // The two evidence consoles share a source tree but have different API proxies. Their distinct
  // modes keep Vite 8's same-root command lock from mistaking the second for a duplicate server.
  webServer: [
    ...(reportEvidence
      ? [5181, 5182].map((api, index) => ({
          command: 'pnpm --dir ../server evidence:report-schedule',
          url: `http://localhost:${api}/v1/brand`,
          env: {
            ...process.env,
            FS_REPORT_SCHEDULE_PORT: String(api),
            FS_REPORT_SCHEDULE_NO_MAIL: index ? '1' : '',
          },
          timeout: 180_000,
          reuseExistingServer: false,
        }))
      : []),
    {
      command: reportEvidence
        ? `pnpm exec vite --mode report-schedule --port ${port} --strictPort`
        : 'sh e2e/stand.sh',
      // The production stand answers health itself; Vite proves its real API through the proxy.
      url: reportEvidence ? `http://localhost:${port}/v1/brand` : `http://localhost:${port}/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5000 },
      stdout: 'ignore',
      stderr: 'pipe',
    },
    ...(reportEvidence
      ? [
          {
            command: `pnpm exec vite --mode report-schedule-no-mail --port ${port + 2} --strictPort`,
            url: `http://localhost:${port + 2}/v1/brand`,
            env: { ...process.env, FS_REPORT_SCHEDULE_API: 'http://localhost:5182' },
            timeout: 180_000,
            reuseExistingServer: false,
            stdout: 'ignore' as const,
            stderr: 'pipe' as const,
          },
        ]
      : []),
    ...(screens
      ? [
          {
            command: `pnpm exec vite build --mode demo --outDir ${demoDir} && pnpm exec vite preview --outDir ${demoDir} --port ${port + 1} --strictPort`,
            url: demoUrl,
            timeout: 180_000,
            reuseExistingServer: false,
            gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5000 },
            stdout: 'ignore' as const,
            stderr: 'pipe' as const,
          },
        ]
      : []),
  ],
});
