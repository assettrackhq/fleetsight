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

  // The account's names open their dialogs: blank keeps Save off and Escape restores the stored value.
  await dialog.getByRole('button', { name: 'Account' }).click();
  const firstRow = dialog.getByRole('button', { name: /^First name/ });
  const firstStored = await firstRow.textContent();
  await firstRow.click();
  const firstDialog = dialog.getByRole('dialog', { name: 'First name', exact: true });
  const first = firstDialog.getByRole('textbox', { name: 'First name', exact: true });
  await expect(first).toBeFocused();
  await expect(first).toHaveValue(/\S/);
  const firstValue = await first.inputValue();
  await first.fill('   ');
  await expect(firstDialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await first.fill('Changed');
  await first.press('Escape');
  await expect(firstDialog).toBeHidden();
  await expect(firstRow).toContainText(firstValue);
  await expect(firstRow).toBeFocused();
  expect(firstStored).toContain(firstValue);

  // General's organization Name opens the same dialog; its Time zone stays a menu row.
  await dialog.getByRole('button', { name: 'General' }).click();
  const orgRow = dialog.getByRole('button', { name: /^Name/ });
  const orgStored = await orgRow.textContent();
  await orgRow.click();
  const orgDialog = dialog.getByRole('dialog', { name: 'Name', exact: true });
  const org = orgDialog.getByRole('textbox', { name: 'Name', exact: true });
  const orgValue = await org.inputValue();
  expect(orgValue).toMatch(/\S/);
  await org.fill('   ');
  await expect(orgDialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await org.fill('Changed');
  await org.press('Escape');
  await expect(orgDialog).toBeHidden();
  await expect(orgRow).toContainText(orgValue);
  await expect(orgRow).toBeFocused();
  expect(orgStored).toContain(orgValue);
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
  const name = await page.evaluate(
    async () =>
      ((await (await fetch('/v1/settings')).json()) as { installName: string }).installName,
  );
  await expect(page.getByRole('button', { name: /^Name/ })).toContainText(name);
  await page.getByRole('button', { name: /Delete organization.*No units remain/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Delete this organization?' });
  const confirm = dialog.getByRole('button', { name: 'Delete organization', exact: true });
  const input = dialog.getByRole('textbox', { name: /^Type .* to confirm$/ });
  await expect(dialog).not.toContainText('Nothing is purged');
  await expect(dialog).toContainText('retention keeps running');
  await expect(dialog).toContainText('only while they are in the Trash');
  await expect(confirm).toBeDisabled();
  await input.fill('wrong');
  await expect(confirm).toBeDisabled();
  await input.fill(name);
  await expect(confirm).toBeEnabled();
  await input.press('Enter');
  await expect(dialog.getByText('Confirmation checked; no organization was deleted')).toBeVisible();
});
