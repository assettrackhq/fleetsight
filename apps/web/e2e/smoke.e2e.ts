// The path a fleet manager walks first: sign in, see the fleet, open an event, find its clip.
// The demo fleet's clips are left pending, so the clip is found waiting, not played.
import type { EventDetails, EventPage, Units } from '@fleetsight-core/contract';
import { expect, type Page, test } from '@playwright/test';
import { OWNER } from './owner.ts';

async function signIn(page: Page, password = OWNER.password) {
  await page.goto('/');
  await page.locator('#email').fill(OWNER.email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signedIn(page: Page) {
  await signIn(page);
  await expect(page.getByRole('navigation')).toBeVisible();
}

const read = async <T>(page: Page, path: string) =>
  (await (await page.request.get(path)).json()) as T;

test('a wrong password is refused at the door', async ({ page }) => {
  await signIn(page, 'not the password at all');
  await expect(page.getByText('Wrong email or password.')).toBeVisible();
  await expect(page.getByRole('navigation')).toBeHidden();
});

test('monitoring lists the demo fleet', async ({ page }) => {
  await signedIn(page);
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  expect(vehicles.length).toBeGreaterThan(0);
  for (const unit of vehicles) await expect(page.getByText(unit.name).first()).toBeVisible();
});

test('an event opens with its clip on the way', async ({ page }) => {
  await signedIn(page);
  const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
  let filmed: string | undefined;
  for (const { event } of events) {
    const details = await read<EventDetails>(page, `/v1/events/${event.id}`);
    if (details.media.some((clip) => clip.status === 'pending')) {
      filmed = event.id;
      break;
    }
  }
  expect(filmed, 'the demo fleet files some events with a clip').toBeDefined();

  await page.goto(`/events/${filmed}`);
  await expect(page.getByText('The clip is still coming from the camera.')).toBeVisible();
});
