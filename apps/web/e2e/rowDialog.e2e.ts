// A setting saved on its own opens a dialog: its current value selected, Save only once it
// changes and is valid, and every way out but Save leaves the value as it was.
import { expect, test } from '@playwright/test';
import type { Unit } from '@routly/contract';

const STAMP = Date.now().toString(36).toUpperCase().padStart(9, '0');

test('a stored setting edits in a dialog and keeps its value unless saved', async ({ page }) => {
  const made = await page.request.post('/v1/vehicles', {
    data: {
      name: `Row dialog ${STAMP}`,
      ident: `${STAMP}1`,
      protocol: 'n9m',
      cameraChannels: 1,
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const unit = (await made.json()) as Unit;
  const path = `/v1/vehicles/${unit.id}`;
  try {
    await page.goto(`/units/${unit.id}?tab=settings`);
    const row = page.getByRole('button', { name: /^Name / });
    const open = async () => {
      await row.click();
      const dialog = page.getByRole('dialog', { name: 'Name', exact: true });
      const field = dialog.getByRole('textbox', { name: 'Name', exact: true });
      const save = dialog.getByRole('button', { name: 'Save', exact: true });
      return { dialog, field, save };
    };

    {
      const { dialog, field, save } = await open();
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(unit.name);
      const selection = await field.evaluate((el) => {
        const input = el as HTMLInputElement;
        return [input.selectionStart, input.selectionEnd, input.value.length];
      });
      expect(selection).toEqual([0, unit.name.length, unit.name.length]);
      await expect(save).toBeDisabled();
      // A name cannot be blank, and spaces around the stored value change nothing.
      await field.fill('   ');
      await expect(save).toBeDisabled();
      await field.fill(`${unit.name}  `);
      await expect(save).toBeDisabled();

      await field.fill('Discarded by Escape');
      await expect(save).toBeEnabled();
      await field.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(row).toContainText(unit.name);
      await expect(row).toBeFocused();
    }

    {
      const { dialog, field } = await open();
      await field.fill('Discarded by Cancel');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(row).toContainText(unit.name);
      await expect(row).toBeFocused();
    }

    {
      const { dialog, field } = await open();
      await field.fill('Discarded by outside');
      await page.mouse.click(5, 5);
      await expect(dialog).toBeHidden();
      await expect(row).toContainText(unit.name);
      await expect(row).toBeFocused();
    }

    {
      const { dialog, field } = await open();
      await field.fill('Discarded by close');
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(row).toContainText(unit.name);
      await expect(row).toBeFocused();
    }

    const renamed = `Saved ${STAMP}`;
    {
      const { dialog, field } = await open();
      const saved = page.waitForResponse(
        (r) => r.url().endsWith(path) && r.request().method() === 'PATCH',
      );
      await field.fill(renamed);
      await field.press('Enter');
      expect((await saved).status()).toBe(200);
      await expect(dialog).toBeHidden();
      await expect(row).toContainText(renamed);
      await expect(row).toBeFocused();
    }

    // A refused write keeps the dialog open with the text typed and says it failed.
    await page.route(`**${path}`, (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 400, json: { error: 'Not saved in this test' } })
        : route.continue(),
    );
    {
      const { dialog, field, save } = await open();
      await field.fill('Refused');
      await save.click();
      await expect(dialog).toBeVisible();
      await expect(field).toHaveValue('Refused');
      await expect(dialog.getByRole('alert')).toBeVisible();
      await field.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(row).toContainText(renamed);
      await expect(row).toBeFocused();
    }

    // A side panel keeps its content behind the dialog, and Escape closes only the dialog.
    await page.unroute(`**${path}`);
    await page.goto('/objects/units');
    await page.getByText(renamed, { exact: true }).click();
    const plate = page.getByRole('button', { name: /^Plate/ });
    await plate.click();
    const details = page.getByRole('dialog', { name: 'Plate', exact: true });
    await expect(details).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(plate).toBeVisible();
    await expect(plate).toBeFocused();
  } finally {
    await page.unroute(`**${path}`);
    await page.request.delete(path);
  }
});

test('a row dialog opens over the Settings window and Escape closes only it', async ({ page }) => {
  await page.goto('/settings/templates/sensors/eh26');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: /^Signal/ }).click();
  const entry = settings.getByRole('region', { name: 'Signal' });
  await expect(entry).toBeVisible();
  const row = entry.getByRole('button', { name: /^Unit/ });
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Unit', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Unit', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeVisible();
  await expect(entry).toBeVisible();
  await expect(row).toBeFocused();
});

test('a late answer leaves a reopened dialog alone and a late refusal is said', async ({
  page,
}) => {
  const made = await page.request.post('/v1/vehicles', {
    data: { name: `Late save ${STAMP}`, ident: `${STAMP}2`, protocol: 'n9m', cameraChannels: 1 },
  });
  expect(made.status(), await made.text()).toBe(201);
  const unit = (await made.json()) as Unit;
  const path = `/v1/vehicles/${unit.id}`;
  try {
    let answer = () => {};
    let refuse = false;
    await page.route(`**${path}`, async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return refuse
        ? route.fulfill({ status: 400, json: { error: 'Refused late.' } })
        : route.continue();
    });
    await page.goto(`/units/${unit.id}?tab=settings`);
    const row = page.getByRole('button', { name: /^Name / });
    const dialog = page.getByRole('dialog', { name: 'Name', exact: true });
    const field = dialog.getByRole('textbox', { name: 'Name', exact: true });
    const saveAndLeave = async (text: string) => {
      const sent = page.waitForRequest((r) => r.url().endsWith(path) && r.method() === 'PATCH');
      await field.fill(text);
      await field.press('Enter');
      await sent;
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    };

    await row.click();
    await saveAndLeave('First name');
    await row.click();
    await field.fill('Second name');
    answer();
    await expect(row).toContainText('First name');
    await expect(field).toHaveValue('Second name');

    refuse = true;
    await saveAndLeave('Second name');
    answer();
    await expect(page.getByText('Name was not saved: Refused late.')).toBeVisible();
    await expect(row).toContainText('First name');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.delete(path);
  }
});
