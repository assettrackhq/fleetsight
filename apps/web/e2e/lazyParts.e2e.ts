// A part of a page that is its own download fails alone, and its retry fetches it again.
import { expect, type Page, test } from '@playwright/test';
import type { EventPage } from '@routly/contract';
import { read } from './read.ts';

const FAILED = 'This part of the page could not be loaded.';

/** Opens a page whose chunk cannot be fetched, past the one reload the console makes by itself. */
async function openWithout(page: Page, chunk: string, path: string) {
  await page.route(`**/assets/${chunk}-*.js`, (route) => route.abort());
  await page.goto(path);
  await expect(page.getByText(FAILED)).toBeVisible();
}

test('an event stays readable without its comment editor, which a retry brings', async ({
  page,
}) => {
  const { events } = await read<EventPage>(page, '/v1/events');
  const event = events[0]?.event;
  if (!event) throw new Error('the demo fleet has events');
  await openWithout(page, 'Composer', `/events/${event.id}`);
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('tab', { name: /^Comments/ }).click();
  await expect(page.getByText(FAILED)).toBeVisible();

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('[contenteditable="true"]')).toBeVisible();
  await expect(page.getByText(FAILED)).toHaveCount(0);
});

test('the other Appearance settings work without the chart settings', async ({ page }) => {
  await openWithout(page, 'Charts', '/settings/appearance');
  const dialog = page.locator('dialog');
  await dialog.getByRole('button', { name: /^Theme/ }).click();
  await expect(dialog.getByRole('button', { name: 'Dark', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.getByText('Charts', { exact: true })).toBeVisible();
  await expect(page.getByText(FAILED)).toHaveCount(0);
});
