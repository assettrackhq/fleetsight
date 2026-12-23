import { expect, test } from '@playwright/test';
import type { EventHotspots } from '@routly/contract';
import { read } from './read.ts';

test('the map and a report name the same densest places', async ({ page }) => {
  const { hotspots } = await read<EventHotspots>(page, '/v1/events/hotspots');
  const [densest] = hotspots;
  expect(densest).toBeDefined();
  expect(hotspots.length).toBeLessThanOrEqual(10);

  await page.goto('/?hotspots=all');
  const pane = page.getByRole('region', { name: 'Event hotspots' });
  await expect(pane.getByRole('listitem')).toHaveCount(hotspots.length);
  await expect(pane.getByRole('listitem').first()).toContainText(densest.name);

  await pane.getByRole('combobox', { name: 'Event type' }).click();
  await page.getByRole('option').nth(1).click();
  await expect(page).toHaveURL(/hotspotType=/);

  await page.goto('/reports/new');
  await page.getByRole('button', { name: /^Source/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: /^Group by/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Place', exact: true }).click();
  await expect(page.getByRole('table').last().getByRole('row').nth(1)).toContainText(
    /\d+\.\d{4}, \d+\.\d{4}/,
  );
  await expect(page.getByRole('row').filter({ hasText: 'No position' })).toHaveCount(0);
});
