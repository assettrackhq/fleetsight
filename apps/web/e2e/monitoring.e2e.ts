import type { Units } from '@fleetsight-core/contract';
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

test('monitoring lists the fleet and opens a unit', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  expect(vehicles.length).toBeGreaterThan(0);

  await page.goto('/');
  for (const unit of vehicles) await expect(page.getByText(unit.name).first()).toBeVisible();

  const [first] = vehicles;
  await page.getByText(first.name).first().click();
  await page
    .getByRole('navigation', { name: 'Path' })
    .getByRole('link', { name: first.name })
    .click();
  await expect(page).toHaveURL(`/units/${first.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(first.name);
  await expect(page.getByText('Trips and stops')).toBeVisible();
});
