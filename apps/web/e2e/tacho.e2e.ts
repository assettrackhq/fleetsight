// A card file dropped in by the office: kept, waiting in the queue, given to a driver, read against
// the driving rules, exported.
// The file is the anonymised sample the server's tests read (MIT, Way Data Technologies Oy).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const CARD = fileURLToPath(
  new URL('../../server/src/domain/tacho/fixtures/card-gen1.ddd', import.meta.url),
);

test('a card file is uploaded, assigned to a driver, read for infringements and exported', async ({
  page,
}) => {
  const label = Date.now().toString(36);
  const name = `Tacho Driver ${label}`;
  // A byte of its own past the file's end, so a retry on the same stand sees a new upload in the
  // unmatched queue rather than the file an earlier run already assigned.
  const bytes = readFileSync(CARD);
  const unique = Buffer.concat([bytes, Buffer.from(label)]);
  const made = await page.request.post('/v1/drivers', { data: { name } });
  expect(made.ok()).toBe(true);
  const driverId = ((await made.json()) as { id: string }).id;
  try {
    await page.goto('/objects/tacho/files');
    await page.getByTestId('tacho-upload').setInputFiles({
      name: `card-${label}.ddd`,
      mimeType: 'application/octet-stream',
      buffer: unique,
    });
    await expect(page.getByRole('status')).toHaveText('1 file kept');

    await page.getByRole('button', { name: 'Unmatched', exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: 'DRIVER0000000100' });
    await row.getByRole('button', { name: 'Assign' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Driver' }).click();
    await page.getByRole('option', { name }).click();
    await dialog.getByRole('button', { name: 'Assign' }).click();
    await expect(page.getByRole('status')).toHaveText('File assigned');
    await expect(page.getByText('Every file has an owner')).toBeVisible();

    await page.getByRole('button', { name: "Drivers' cards", exact: true }).click();
    const driver = page.getByRole('row').filter({ hasText: name });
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
  } finally {
    await page.request.post(`/v1/drivers/${driverId}/erase`);
  }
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

test('an import that outlasts the request shows its result once it ends', async ({ page }) => {
  const state = {
    configured: true,
    company: { id: '3f1c2a54-1d1e-4c55-9a0e-1f2a3b4c5d6e', name: 'Haulage' },
    canStore: true,
    running: false,
    checkpoint: null,
    lastRunAt: null as string | null,
    lastError: null as string | null,
    imported: 0,
  };
  await page.route('**/v1/tacho/sync', (route) => route.fulfill({ json: state }));
  await page.route('**/v1/tacho/sync/run', (route) => {
    state.running = true;
    return route.fulfill({ json: state });
  });
  await page.goto('/objects/tacho/files');
  await page.getByRole('button', { name: 'TachoSync' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Not imported yet')).toBeVisible();

  await dialog.getByRole('button', { name: 'Import now' }).click();
  await expect(dialog.getByText('Importing now')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import now' })).toBeDisabled();

  Object.assign(state, {
    running: false,
    lastRunAt: new Date().toISOString(),
    lastError: 'vehicle.ddd: TachoSync cut the download short',
    imported: 12,
  });
  await expect(dialog.getByText('12 files imported')).toBeVisible();
  await expect(dialog.getByText('Last import')).toBeVisible();
  await expect(dialog.getByText('TachoSync cut the download short')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import now' })).toBeEnabled();
});
