// The Settings window's menus open over the native dialog it lives in, and its sections have no
// repeated title row or per-group reset rows.
import { expect, test } from '@playwright/test';

test('menus open inside the Settings window and appearance rows have no resets', async ({
  page,
}) => {
  await page.goto('/settings/appearance');
  const dialog = page.locator('dialog');
  await expect(dialog.getByRole('button', { name: /^Base colour/ })).toBeVisible();

  await expect(dialog.getByRole('heading', { name: 'Appearance', level: 2 })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Reset / })).toHaveCount(0);

  await dialog.getByRole('button', { name: /^Base colour/ }).click();
  await expect(dialog.getByRole('button', { name: 'Stone', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Stone', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Base colour/ })).toContainText('Stone');

  await dialog.getByRole('button', { name: /^Accent/ }).click();
  await expect(dialog.getByRole('button', { name: 'Teal', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Teal', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Accent/ })).toContainText('Teal');

  // Put the owner's look back for the rest of the suite.
  await dialog.getByRole('button', { name: /^Base colour/ }).click();
  await dialog.getByRole('button', { name: 'Neutral', exact: true }).click();
  await dialog.getByRole('button', { name: /^Accent/ }).click();
  await dialog.getByRole('button', { name: 'Brand', exact: true }).click();

  // Another menu row in the window: General's time zone picker.
  await dialog.getByRole('button', { name: 'General' }).click();
  await dialog.getByRole('button', { name: /^Time zone/ }).click();
  await expect(dialog.getByRole('textbox', { name: 'Search', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});
