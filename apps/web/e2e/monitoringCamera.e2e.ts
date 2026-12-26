// A unit without a camera in Monitoring: never offered for video, whatever the address asks, while
// a unit with one keeps all of it. The demo fleet is all cameras, so its answer is changed here.
import { expect, type Page, test } from '@playwright/test';
import type { EventDetails, EventPage, Units } from '@routly/contract';
import { read } from './read.ts';

type Fleet = Record<'tracker' | 'camera' | 'quiet', Units['vehicles'][number]>;

/** The first unit has no camera and is on the line, the second has one online, the third offline. */
async function fleet(page: Page): Promise<Fleet> {
  const answer = await read<Units>(page, '/v1/vehicles');
  const [first, second, third] = answer.vehicles;
  const tracker = { ...first, connected: true, cameraChannels: null, channels: [] };
  const camera = { ...second, connected: true };
  const quiet = { ...third, connected: false };
  await page.route('**/v1/vehicles', (route) =>
    route.fulfill({ json: { ...answer, vehicles: [tracker, camera, quiet] } }),
  );
  return { tracker, camera, quiet };
}

/** The windows up on the live wall. */
const wall = (page: Page) => page.locator('section[style*="z-index"]');
const line = (page: Page, name: string) =>
  page.getByRole('listitem').getByRole('button', { name: new RegExp(name) });

test('Live opens a camera the address names, and nothing for a unit without one', async ({
  page,
}) => {
  const { tracker, camera, quiet } = await fleet(page);
  await page.goto(`/?view=live&unit=${tracker.id}`);
  await expect(line(page, camera.name)).toBeVisible();
  await expect(line(page, tracker.name)).toHaveCount(0);
  await expect(line(page, quiet.name)).toHaveCount(0);
  await expect(page.locator('[aria-current="true"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: tracker.name })).toHaveCount(0);

  // The unit it named holds no place: the first window opens in the wall's corner.
  await line(page, camera.name).click();
  await expect(wall(page)).toHaveCount(1);
  await expect(wall(page)).toHaveCSS('left', '0px');

  await page.goto(`/?view=live&unit=${camera.id}`);
  await expect(wall(page)).toHaveCount(1);
  await expect(line(page, camera.name)).toHaveAttribute('aria-current', 'true');
  // Taken down, it stays down while the address still names it.
  await line(page, camera.name).click();
  await expect(wall(page)).toHaveCount(0);
});

test('a saved layout brings back its cameras without a unit that has none', async ({ page }) => {
  const { tracker, camera } = await fleet(page);
  const tile = (vehicleId: string) => ({ vehicleId, channel: 1, span: 1 });
  await page.route('**/v1/live/layouts', (route) =>
    route.fulfill({
      json: { layouts: [{ id: 'l1', name: 'Yard', tiles: [tile(tracker.id), tile(camera.id)] }] },
    }),
  );
  // Nothing is ordered from a camera or recorded on the shared stand.
  await page.route(/\/v1\/live\/(?!layouts)/, (route) =>
    route.fulfill({ status: 503, json: { error: 'no camera here' } }),
  );
  await page.goto('/?view=live');
  await expect(line(page, camera.name)).toBeVisible();
  await page.getByRole('combobox', { name: 'Layout' }).click();
  await page.getByRole('option', { name: 'Yard' }).click();
  await expect(wall(page)).toHaveCount(1);
  await expect(wall(page)).toHaveCSS('left', '0px');
});

test('a camera on the wall still counts when the group filter leaves its unit out', async ({
  page,
}) => {
  const { tracker, camera } = await fleet(page);
  const tiles = [{ vehicleId: camera.id, channel: 1, span: 1 }];
  await page.route('**/v1/live/layouts', (route) =>
    route.fulfill({ json: { layouts: [{ id: 'l1', name: 'Yard', tiles }] } }),
  );
  // Nothing is ordered from a camera or recorded on the shared stand.
  await page.route(/\/v1\/live\/(?!layouts)/, (route) => route.fulfill({ json: { id: 'r1' } }));
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: `Left out ${Date.now()}`, unitIds: [tracker.id] },
  });
  expect(made.ok()).toBe(true);
  const group = (await made.json()) as { id: string; name: string };
  try {
    await page.goto('/?view=live');
    await expect(line(page, camera.name)).toBeVisible();
    const save = page.getByRole('button', { name: 'Save layout' });
    await expect(save).toBeDisabled();
    await page.getByRole('combobox', { name: 'Layout' }).click();
    await page.getByRole('option', { name: 'Yard' }).click();
    await expect(save).toBeEnabled();

    await page
      .getByRole('region', { name: 'Units' })
      .getByRole('button', { name: 'Settings' })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: group.name }).click();
    await expect(line(page, camera.name)).toHaveCount(0);
    await expect(save).toBeEnabled();
  } finally {
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});

test('a video module in the address is the card for a unit without a camera', async ({ page }) => {
  const { tracker, camera } = await fleet(page);
  for (const module of ['video', 'live', 'media', 'footage']) {
    await page.goto(`/?unit=${tracker.id}&module=${module}&video=history`);
    await expect(page.getByRole('button', { name: /^Timeline/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Video/ })).toHaveCount(0);
    await expect(page).toHaveURL(`/?unit=${tracker.id}`);
  }
  await page.goto(`/?unit=${camera.id}&module=video&video=library`);
  await expect(page.getByRole('button', { name: 'Library', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/module=video/);
});

test('rows arranged on a card without video keep it for the other units', async ({ page }) => {
  const { tracker, camera } = await fleet(page);
  const rows = page.getByRole('button', { name: /^(Info|Timeline|Video)/ });
  await page.goto(`/?unit=${tracker.id}`);
  await expect(rows).toHaveText([/^Info/, /^Timeline/]);

  await page.getByRole('button', { name: 'More', exact: true }).click();
  // Info, Timeline and Commands: no Video.
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  await page.getByRole('button', { name: 'Edit chips' }).click();
  await page.locator('[data-row="timeline"]').press('Alt+ArrowUp');
  await expect(rows).toHaveText([/^Timeline/, /^Info/]);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Info' }).click();

  await page.goto(`/?unit=${camera.id}`);
  await expect(rows).toHaveText([/^Timeline/, /^Video/]);
});

test("a unit without a camera says nothing of one on its page and on its task's", async ({
  page,
}) => {
  const { tracker, camera } = await fleet(page);
  for (const one of [tracker, camera])
    await page.route(`**/v1/vehicles/${one.id}`, (route) => route.fulfill({ json: one }));
  const link = page.getByRole('heading', { level: 1 }).getByRole('img', { name: 'Connected' });
  await page.goto(`/units/${camera.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(camera.name);
  await expect(link).toBeVisible();
  await page.goto(`/units/${tracker.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(tracker.name);
  await expect(link).toHaveCount(0);

  // Its task keeps the map of where it happened.
  const { events } = await read<EventPage>(page, `/v1/events?unit=${tracker.id}`);
  const id = events[0]?.event.id;
  const task = await read<EventDetails>(page, `/v1/events/${id}`);
  await page.route(`**/v1/events/${id}`, (route) =>
    route.fulfill({ json: { ...task, media: [] } }),
  );
  await page.goto(`/events/${id}`);
  await expect(page.getByRole('region', { name: 'Map' }).first()).toBeVisible();
  await expect(page.getByText('No footage for this event.')).toHaveCount(0);
});
