// A card file dropped in by the office: kept, waiting in the queue, given to a driver, read against
// the driving rules, exported.
// The file is the anonymised sample the server's tests read (MIT, Way Data Technologies Oy).
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const CARD = fileURLToPath(
  new URL('../../server/src/domain/tacho/fixtures/card-gen1.ddd', import.meta.url),
);

test('a card file is uploaded, assigned to a driver, read for infringements and exported', async ({
  page,
}) => {
  const made = await page.request.post('/v1/drivers', { data: { name: 'Tacho Driver' } });
  expect(made.ok()).toBe(true);

  await page.goto('/objects/tacho/files');
  await page.getByTestId('tacho-upload').setInputFiles(CARD);
  await expect(page.getByRole('status')).toHaveText('1 file kept');

  await page.getByRole('button', { name: 'Unmatched', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'DRIVER0000000100' });
  await row.getByRole('button', { name: 'Assign' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Driver' }).click();
  await page.getByRole('option', { name: 'Tacho Driver' }).click();
  await dialog.getByRole('button', { name: 'Assign' }).click();
  await expect(page.getByRole('status')).toHaveText('File assigned');
  await expect(page.getByText('Every file has an owner')).toBeVisible();

  await page.getByRole('button', { name: "Drivers' cards", exact: true }).click();
  const driver = page.getByRole('row').filter({ hasText: 'Tacho Driver' });
  await driver.getByRole('button', { name: 'Infringements' }).click();
  const reading = page.getByTestId('tacho-compliance');
  await expect(reading.getByText('Read from 0 card files')).toBeVisible();
  await expect(reading.getByText(/^No card file covers /)).toBeVisible();
  await expect(reading.getByText('No infringements in this period')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();

  await driver.getByRole('button', { name: "Driver's copy" }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/^tachograph_\d{4}-\d{2}-\d{2}_/);
});

test('an install without FS_SECRET_KEY says so before a TachoSync key is typed', async ({
  page,
}) => {
  await page.goto('/objects/tacho/files');
  await page.getByRole('button', { name: 'TachoSync' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Teltonika TachoSync' })).toBeVisible();
  await expect(dialog.getByText('Set FS_SECRET_KEY on this install')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Find companies' })).toBeDisabled();
});
