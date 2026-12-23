// A passkey in a real browser: Chromium's virtual authenticator stands in for the phone. Each test
// has a person of its own, because removing a passkey ends that person's other sessions.
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { SIGNED_IN } from './owner.ts';

const PASSWORD = 'a passkey smoke password';

async function newPerson(owner: APIRequestContext, email: string) {
  const invited = await owner.post('/v1/users/invites', { data: { email, role: 'viewer' } });
  expect(invited.status()).toBe(201);
  const { link } = (await invited.json()) as { link: string };
  const token = link.split('/').at(-1);
  const joined = await owner.post('/v1/users/join', {
    data: { token, name: 'Pat Keys', password: PASSWORD },
  });
  expect(joined.status()).toBe(201);
}

async function signInByPassword(page: Page, email: string) {
  await page.goto('/');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation')).toBeVisible();
}

async function authenticator(page: Page, hasResidentKey: boolean) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: hasResidentKey ? 'internal' : 'usb',
      hasResidentKey,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

async function askToAdd(page: Page, name: string) {
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Add passkey' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add passkey' });
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Current password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  return dialog;
}

test.use({ storageState: { cookies: [], origins: [] } });

test('a passkey added in Account signs in, until it is removed', async ({ page, playwright }) => {
  const baseURL = test.info().project.use.baseURL;
  const owner = await playwright.request.newContext({ baseURL, storageState: SIGNED_IN });
  await newPerson(owner, 'passkey@example.com');
  await authenticator(page, true);
  await signInByPassword(page, 'passkey@example.com');

  const adding = await askToAdd(page, 'Test phone');
  await expect(adding).toBeHidden();
  const row = page.getByRole('row').filter({ hasText: 'Test phone' });
  await expect(row).toContainText('Never');

  await page.context().clearCookies();
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('navigation')).toBeVisible();

  await page.goto('/settings/account');
  await expect(row).not.toContainText('Never');
  await row.getByRole('button', { name: 'Remove' }).click();
  const removing = page.getByRole('dialog', { name: 'Remove Test phone?' });
  await removing.locator('input[type=password]').fill(PASSWORD);
  await removing.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No passkeys')).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByText('That passkey does not sign in here.')).toBeVisible();
});

test('an authenticator that cannot store a passkey adds nothing', async ({ page, playwright }) => {
  const baseURL = test.info().project.use.baseURL;
  const owner = await playwright.request.newContext({ baseURL, storageState: SIGNED_IN });
  await newPerson(owner, 'no-passkey@example.com');
  await authenticator(page, false);
  await signInByPassword(page, 'no-passkey@example.com');

  const finished: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/v1/auth/passkeys')) finished.push(r.url());
  });
  const adding = await askToAdd(page, 'Old key');
  await expect(adding.getByRole('button', { name: 'Continue' })).toBeEnabled();
  await expect(adding).toBeVisible();
  expect(finished).toEqual([]);
  const held = await page.request.get('/v1/auth/passkeys');
  expect(await held.json()).toEqual({ passkeys: [] });
});
