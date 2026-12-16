// The customer's first question: what the camera saw on this unit at that moment.
import type { Units } from '@fleetsight-core/contract';
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

test('footage asked for on a unit lands among the requests', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles.find((one) => (one.cameraChannels ?? 0) > 0);
  expect(unit, 'the demo fleet has a camera').toBeDefined();

  await page.goto(`/units/${unit?.id}`);
  await page.getByRole('button', { name: 'Video', exact: true }).click();
  await page.getByRole('button', { name: 'Requests', exact: true }).click();
  await page.getByRole('button', { name: 'Request footage' }).click();
  await page.getByRole('button', { name: /^Request( when online)?$/ }).click();
  await expect(page.getByRole('status')).toHaveText(
    /^(Requested\.|Queued until the camera is online\.)$/,
  );

  await page.goto('/video/requests');
  // The demo's own uploads were asked for by nobody; the owner's request is the one with a name.
  await expect(
    page.getByRole('row').filter({ hasText: unit?.name }).filter({ hasText: 'Owner' }),
  ).toBeVisible();
});
