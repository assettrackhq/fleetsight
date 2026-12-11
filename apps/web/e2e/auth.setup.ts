// Signs the owner in through the form once, so the tests after it start inside the console.
import { expect, test as setup } from '@playwright/test';
import { OWNER, SIGNED_IN } from './owner.ts';

setup('the owner signs in', async ({ page }) => {
  await page.goto('/');
  await page.locator('#email').fill(OWNER.email);
  await page.locator('#password').fill(OWNER.password);
  const signedIn = page.waitForResponse((r) => r.url().endsWith('/v1/auth/sign-in'));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  expect((await signedIn).ok()).toBe(true);

  // The first-run brand wizard stands in front of every screen until it is done once.
  expect((await page.request.put('/v1/settings', { data: { brandSetUp: true } })).ok()).toBe(true);
  await page.goto('/');
  await expect(page.getByRole('navigation')).toBeVisible();
  await page.context().storageState({ path: SIGNED_IN });
});
