// Two zones saved while the session is still being read: one more read follows, and the screens end
// up in the zone saved last. The session and the save are answered here, so the stand keeps its zone.
import { expect, test } from '@playwright/test';
import type { Me, Settings } from '@routly/contract';
import { read } from './read.ts';

test('zones saved while the session is being read are followed by one more read', async ({
  page,
}) => {
  await page.goto('/reports');
  const me = await read<Me>(page, '/v1/auth/me');
  let settings: Settings = {
    ...(await read<Settings>(page, '/v1/settings')),
    timezone: 'Europe/Warsaw',
    timezoneSet: true,
  };

  let reads = 0;
  let holding = false;
  let release = () => {};
  const released = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/v1/auth/me', async (route) => {
    reads += 1;
    // The answer is made before the wait, as a server's would be: it knows nothing of a later save.
    const json = {
      ...me,
      readerTimezone: settings.timezone,
      organizationTimezone: settings.timezone,
    };
    if (holding) {
      holding = false;
      await released;
    }
    await route.fulfill({ json });
  });
  await page.route('**/v1/settings', async (route) => {
    if (route.request().method() === 'PUT')
      settings = { ...settings, ...route.request().postDataJSON() };
    await route.fulfill({ json: settings });
  });

  await page.reload();
  await expect(page.getByText('Times in Europe/Warsaw').first()).toBeVisible();

  // Settings opens over the report, which stays mounted under it.
  await page.keyboard.press('Control+,');
  const dialog = page.locator('dialog');
  await dialog.getByRole('button', { name: 'General' }).click();
  const row = dialog.getByRole('button', { name: /^Time zone/ });
  const save = async (city: string) => {
    await row.click();
    await dialog.getByRole('textbox', { name: 'Search', exact: true }).fill(city);
    await dialog.getByRole('button', { name: new RegExp(`^${city} \\(UTC`) }).click();
    await expect(row).toContainText(city);
  };

  const before = reads;
  holding = true;
  await save('Tokyo');
  await expect.poll(() => reads).toBe(before + 1);
  await save('Dubai');
  await save('New York');
  expect(reads).toBe(before + 1);

  release();
  await expect(page.getByText('Times in America/New_York').first()).toBeAttached();
  expect(reads).toBe(before + 2);
});
