// Hosted-only: the production report APIs and scheduler, a real browser and a loopback SMTP relay.
import { type APIResponse, expect, type Page, type TestInfo, test } from '@playwright/test';
import type {
  People,
  ReportScheduleAnswer,
  ReportScheduleRuns,
  SavedReport,
} from '@routly/contract';

const email = process.env.E2E_EMAIL ?? 'e2e@example.com';
const password = process.env.E2E_PASSWORD ?? 'e2e smoke password';
const primary = process.env.FS_REPORT_SCHEDULE_API ?? 'http://localhost:5181';
const noMail = 'http://localhost:5182';
const noMailWeb = `http://localhost:${Number(process.env.E2E_PORT) + 2}`;

test.skip(!process.env.CI, 'Visual evidence runs only in the hosted browser job.');
test.setTimeout(90_000);

async function answer<T>(call: Promise<APIResponse>): Promise<T> {
  const response = await call;
  expect(response.ok(), `${response.status()}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}
async function prepare(page: Page, name: string, api = primary) {
  const made = await answer<SavedReport>(
    page.request.post(`${api}/v1/reports/saved`, {
      data: { name, spec: { source: 'units', columns: ['unit', 'plate'] } },
    }),
  );
  return made.id;
}
async function choose(page: Page, field: string, option: string) {
  await page.getByRole('button', { name: new RegExp(`^${field}:`), exact: false }).click();
  await page.getByRole('button', { name: option, exact: true }).click();
}
async function recipients(page: Page, width: number, names: string[]) {
  await page.getByRole('button', { name: /^Recipients:/ }).click();
  for (const name of names) {
    const address =
      name === 'Accepted'
        ? `recover-${width}@example.test`
        : name === 'Failed'
          ? `refused-${width}@example.test`
          : (await answer<People>(page.request.get(`${primary}/v1/users`))).users.find(
              (one) => one.email === email,
            )!.email;
    const label =
      name === 'Owner' ? `Owner · ${address}` : `${name} recipient ${width} · ${address}`;
    await page.getByRole('button', { name: label, exact: true }).click();
  }
  await page.keyboard.press('Escape');
}
async function open(page: Page, report: string, width: number, origin?: string) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${origin ?? ''}/reports/${report}?schedule`);
  await expect(page.getByTestId('report-schedules')).toBeVisible();
}
async function create(page: Page, report: string, width: number, names: string[]) {
  await open(page, report, width);
  await recipients(page, width, names);
  await choose(page, 'Cadence', 'Daily');
  await page.getByLabel('Time', { exact: true }).fill('09:05');
  await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
  await expect(page.getByTestId('schedule-summary')).toBeVisible();
  await expect(page.getByText('Never run', { exact: true })).toBeVisible();
}
async function runAt(page: Page, report: string) {
  const { schedule } = await answer<ReportScheduleAnswer>(
    page.request.get(`${primary}/v1/reports/saved/${report}/schedule`),
  );
  expect(schedule.nextRunAt).not.toBeNull();
  await answer(
    page.request.post(`${primary}/__scheduled-report-boundary`, {
      data: { at: schedule.nextRunAt },
    }),
  );
  return (
    await answer<ReportScheduleRuns>(
      page.request.get(`${primary}/v1/reports/saved/${report}/schedule/runs`),
    )
  ).runs[0]!;
}
async function shoot(page: Page, info: TestInfo, width: number, label: string) {
  const panel = page.getByTestId('report-schedules');
  await panel.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  const path = info.outputPath(`report-schedule-${width}-${label}.png`);
  await page.screenshot({ path, fullPage: true });
  await info.attach(`report-schedule-${width}-${label}`, { path, contentType: 'image/png' });
}

for (const width of [1280, 375] as const) {
  test.describe(`Real scheduled mail at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });
    test('creates, edits, pauses, resumes and deletes a schedule', async ({ page }, info) => {
      const report = await prepare(page, `Schedule cadence ${width}`);
      await open(page, report, width);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('button', { name: 'Schedule', exact: true }).click();
      await expect(page.getByTestId('report-schedules')).toBeHidden();
      expect(page.url()).not.toContain('schedule=');
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('button', { name: 'Schedule', exact: true }).click();
      await expect(page.getByTestId('report-schedules')).toBeVisible();
      expect(page.url()).toContain('schedule=open');
      await recipients(page, width, ['Accepted']);
      await choose(page, 'Cadence', 'Weekly');
      await choose(page, 'Day of week', 'Wed');
      await page.getByLabel('Time', { exact: true }).fill('09:05');
      await expect(page.getByLabel('Time zone', { exact: true })).toHaveValue('UTC');
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
      await expect(page.getByTestId('report-schedules')).toContainText('Weekly 09:05 · Wed');
      await shoot(page, info, width, 'creation');
      await page.getByRole('button', { name: 'Pause schedule', exact: true }).click();
      await expect(page.getByText('Not scheduled while paused', { exact: true })).toBeVisible();
      await page
        .getByTestId('schedule-summary')
        .getByRole('button', { name: 'Edit', exact: true })
        .click();
      await choose(page, 'Cadence', 'Monthly');
      await choose(page, 'Day of month', 'Day 15');
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
      await page.getByRole('button', { name: 'Resume schedule', exact: true }).click();
      await expect(page.getByTestId('report-schedules')).toContainText('Monthly 09:05 · Day 15');
      await expect(page.getByText('Not scheduled while paused', { exact: true })).toHaveCount(0);
      await shoot(page, info, width, 'next-active');
      await page
        .getByTestId('schedule-summary')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      await page
        .getByRole('dialog', { name: 'Delete Schedule?', exact: true })
        .getByRole('button', { name: 'Delete it', exact: true })
        .click();
      await expect(page.getByTestId('schedule-editor')).toBeVisible();
      const removed = await page.request.get(`${primary}/v1/reports/saved/${report}/schedule`);
      expect(removed.status()).toBe(404);
    });
    test('persists partial SMTP outcomes and retries only failed recipients in that run', async ({
      page,
    }, info) => {
      const report = await prepare(page, `Schedule partial ${width}`);
      await create(page, report, width, ['Owner', 'Accepted', 'Failed']);
      await shoot(page, info, width, 'last');
      const first = await runAt(page, report);
      expect(first.status).toBe('partial');
      expect(first.recipients).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ email, status: 'sent' }),
          expect.objectContaining({ email: `recover-${width}@example.test`, status: 'failed' }),
          expect.objectContaining({ email: `refused-${width}@example.test`, status: 'failed' }),
        ]),
      );
      await open(page, report, width);
      await expect(page.getByTestId('report-schedules')).toContainText('Partially delivered');
      await shoot(page, info, width, 'partial');
      await page
        .getByRole('button', { name: `Retry failed addresses for run ${first.id}`, exact: true })
        .click();
      await expect(page.getByTestId('report-schedules')).toContainText('Delivery attempts: 2');
      await open(page, report, width);
      const retried = await answer<ReportScheduleAnswer>(
        page.request.get(`${primary}/v1/reports/saved/${report}/schedule`),
      );
      expect(retried.schedule.lastRunId).toBe(first.id);
      const runs = await answer<ReportScheduleRuns>(
        page.request.get(`${primary}/v1/reports/saved/${report}/schedule/runs`),
      );
      expect(runs.runs).toHaveLength(1);
      expect(runs.runs[0]!.recipients.find((one) => one.email.startsWith('recover-'))!.status).toBe(
        'sent',
      );
      expect(runs.runs[0]!.recipients.find((one) => one.email === email)!.status).toBe('sent');
      expect(runs.runs[0]!.recipients.find((one) => one.email.startsWith('refused-'))!.status).toBe(
        'failed',
      );
      await shoot(page, info, width, 'retry');
    });
    test('shows a permanent SMTP failure without claiming delivery', async ({ page }, info) => {
      const report = await prepare(page, `Schedule refused ${width}`);
      await create(page, report, width, ['Failed']);
      const failed = await runAt(page, report);
      expect(failed.status).toBe('failed');
      await open(page, report, width);
      await expect(page.getByTestId('report-schedules')).toContainText('Delivery failed');
      await shoot(page, info, width, 'failed');
    });
    test('shows missing mail configuration and the blank-recipient guard', async ({
      page,
    }, info) => {
      await page.goto(noMailWeb);
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByRole('navigation')).toBeVisible();
      const report = await prepare(page, `Schedule missing mail ${width}`, noMail);
      await open(page, report, width, noMailWeb);
      await expect(page.getByRole('button', { name: 'Save schedule', exact: true })).toBeDisabled();
      await expect(
        page.getByText('Email delivery is not configured.', { exact: false }),
      ).toBeVisible();
      await expect(
        page.getByText('Choose at least one current member', { exact: false }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: /^Recipients:/ })).toContainText(
        'No recipients selected',
      );
      const enabled = page.getByLabel('Schedule enabled', { exact: true });
      await page.getByText('Schedule enabled', { exact: true }).click();
      await expect(enabled).not.toBeChecked();
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
      await expect(page.getByTestId('schedule-summary')).toBeVisible();
      await expect(page.getByTestId('schedule-summary')).toContainText(
        'No recipients selected while paused',
      );
      await page
        .getByTestId('schedule-summary')
        .getByRole('button', { name: 'Edit', exact: true })
        .click();
      await page.getByText('Schedule enabled', { exact: true }).click();
      await expect(enabled).toBeChecked();
      await expect(page.getByRole('button', { name: 'Save schedule', exact: true })).toBeDisabled();
      const owner = await answer<People>(page.request.get(`${noMail}/v1/users`));
      const refusal = await page.request.put(`${noMail}/v1/reports/saved/${report}/schedule`, {
        data: {
          cadence: 'daily',
          atTime: '09:05',
          zone: 'UTC',
          recipientIds: [owner.users.find((one) => one.email === email)!.id],
          enabled: true,
        },
      });
      expect(refusal.status()).toBe(400);
      expect(await refusal.json()).toMatchObject({ field: 'mail' });
      await shoot(page, info, width, 'missing-mail');
    });
  });
}
