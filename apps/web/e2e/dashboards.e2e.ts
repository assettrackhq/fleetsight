import type { Dashboard } from '@fleetsight-core/contract';
import { expect, test } from '@playwright/test';

test('a dashboard is made from a template', async ({ page }) => {
  await page.goto('/dashboards/templates');
  const made = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
  await page.getByRole('button', { name: 'Use it' }).first().click();
  const { id, name } = (await (await made).json()) as Dashboard;

  await expect(page).toHaveURL(new RegExp(`/dashboards/${id}(\\?|$)`));
  await expect(page.getByText(name).first()).toBeVisible();
});
