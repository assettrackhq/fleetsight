// The Settings window's menus open over the native dialog it lives in, and Appearance offers only
// the rows that remain, grouped in two.
import { expect, test } from '@playwright/test';

test('menus open inside the Settings window and Appearance has only the kept rows', async ({
  page,
}) => {
  await page.goto('/settings/appearance');
  const dialog = page.locator('dialog');
  await expect(dialog.getByRole('button', { name: /^Theme/ })).toBeVisible();

  await expect(dialog.getByRole('heading', { name: 'Appearance', level: 2 })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Reset / })).toHaveCount(0);
  for (const gone of ['Base colour', 'Corners', 'Line', 'Fade under lines'])
    await expect(dialog.getByRole('button', { name: new RegExp(`^${gone}`) })).toHaveCount(0);

  await dialog.getByRole('button', { name: /^Theme/ }).click();
  await expect(dialog.getByRole('button', { name: 'Dark', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Theme/ })).toContainText('Dark');

  await dialog.getByRole('button', { name: /^Accent/ }).click();
  await expect(dialog.getByRole('button', { name: 'Teal', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Teal', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Accent/ })).toContainText('Teal');

  // Put the owner's look back for the rest of the suite.
  await dialog.getByRole('button', { name: /^Theme/ }).click();
  await dialog.getByRole('button', { name: 'Light', exact: true }).click();
  await dialog.getByRole('button', { name: /^Accent/ }).click();
  await dialog.getByRole('button', { name: 'Brand', exact: true }).click();

  // The name rows are plain fields in the row: blank reverts and Escape restores the stored value.
  await dialog.getByRole('button', { name: 'Account' }).click();
  const first = dialog.getByRole('textbox', { name: 'First name' });
  await expect(first).toHaveValue(/\S/);
  const firstStored = await first.inputValue();
  await first.fill('   ');
  await first.press('Enter');
  await expect(first).toHaveValue(firstStored);
  await first.fill('Changed');
  await first.press('Escape');
  await expect(first).toHaveValue(firstStored);

  // Another menu row in the window: General's time zone picker.
  await dialog.getByRole('button', { name: 'General' }).click();
  const org = dialog.getByRole('textbox', { name: 'Name', exact: true });
  await expect(org).toHaveValue(/\S/);
  const orgStored = await org.inputValue();
  await org.fill('   ');
  await org.press('Enter');
  await expect(org).toHaveValue(orgStored);
  await org.fill('Changed');
  await org.press('Escape');
  await expect(org).toHaveValue(orgStored);
  await dialog.getByRole('button', { name: /^Time zone/ }).click();
  await expect(dialog.getByRole('textbox', { name: 'Search', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('organization deletion confirms the exact name without deleting the shared fleet', async ({
  page,
}) => {
  await page.route('**/v1/settings', async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { installName: string };
    await route.fulfill({ response, json: { ...settings, unitsLeft: 0 } });
  });
  await page.route('**/v1/settings/organization', (route) =>
    route.fulfill({
      status: 400,
      json: { error: 'Confirmation checked; no organization was deleted' },
    }),
  );
  await page.goto('/settings/general');
  const name = await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue();
  await page.getByRole('button', { name: /Delete organization.*No units remain/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Delete this organization?' });
  const confirm = dialog.getByRole('button', { name: 'Delete organization', exact: true });
  const input = dialog.getByRole('textbox', { name: /^Type .* to confirm$/ });
  await expect(confirm).toBeDisabled();
  await input.fill('wrong');
  await expect(confirm).toBeDisabled();
  await input.fill(name);
  await expect(confirm).toBeEnabled();
  await input.press('Enter');
  await expect(dialog.getByText('Confirmation checked; no organization was deleted')).toBeVisible();
});
