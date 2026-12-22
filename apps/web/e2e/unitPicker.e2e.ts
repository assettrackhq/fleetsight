import { expect, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { read } from './read.ts';

test('a model filter and one select all pick its units, and a chip takes one back', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const [first] = vehicles;
  const same = vehicles.filter((v) => v.model === first.model);
  await page.goto('/reports');
  await page.getByRole('button', { name: /^Units/ }).click();
  await page.getByRole('combobox', { name: 'Model' }).click();
  await page.getByRole('option', { name: first.model, exact: true }).click();
  await page.getByRole('button', { name: `Select all ${same.length}`, exact: true }).click();
  const chip = page.getByRole('button', { name: `Remove ${first.name}`, exact: true });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toBeHidden();
});
