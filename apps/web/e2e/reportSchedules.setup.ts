// Authenticate the shared browser origin against the primary real API before evidence scenarios run.
import { expect, request, test as setup } from '@playwright/test';

const primary = process.env.FS_REPORT_SCHEDULE_API ?? 'http://localhost:5181';

setup('schedule evidence owner', async () => {
  const context = await request.newContext({ baseURL: primary });
  const signedIn = await context.post('/v1/auth/sign-in', {
    data: { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD },
  });
  expect(signedIn.ok(), await signedIn.text()).toBe(true);
  const settings = await context.put('/v1/settings', {
    data: { timezone: 'UTC', installName: 'Routly' },
  });
  expect(settings.ok(), await settings.text()).toBe(true);
  await context.storageState({ path: 'test-results/.auth/schedule-owner.json' });
  await context.dispose();
});
