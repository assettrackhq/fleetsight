import { expect, test } from '@playwright/test';
import { OWNER } from './owner.ts';

test.use({ storageState: { cookies: [], origins: [] } });

test('a wrong password is refused at the door', async ({ page }) => {
  await page.goto('/');
  await page.locator('#email').fill(OWNER.email);
  await page.locator('#password').fill('not the password at all');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Wrong email or password.')).toBeVisible();
  await expect(page.getByRole('navigation')).toBeHidden();
});
