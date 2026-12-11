import type { Units } from '@fleetsight-core/contract';
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

test('the trips report runs over the last week', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  await page.goto('/reports');
  await expect(page.getByRole('row', { name: 'Trips' })).toBeVisible();
  const trips = page.getByRole('table').last();
  await expect(trips.getByRole('columnheader', { name: 'Distance (km)' })).toBeVisible();
  await expect(trips.getByRole('cell', { name: vehicles[0].name }).first()).toBeVisible();
});
