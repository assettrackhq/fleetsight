// The question before a saved command, held by the screen: it outlives the line it was asked from,
// and one command's answer never reaches the question about another. Runs are answered here, so
// nothing is sent to a device.
import { expect, type Page, type Route, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { line } from './line.ts';
import { read } from './read.ts';

/** Two saved commands that fit the first unit; a run waits in `runs` until the test answers it. */
async function stand(page: Page) {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  const runs: Route[] = [];
  const saved = (id: string, name: string) => ({
    id,
    name,
    profile: unit.model,
    command: 'config.get',
    properties: { keys: ['0x0029'] },
    protocol: unit.protocol ?? unit.expectedProtocol,
    revision: 1,
  });
  await page.route('**/v1/commands/templates/*/run', (route) => void runs.push(route));
  await page.route('**/v1/commands/templates?*', (route) =>
    route.fulfill({
      json: {
        templates: [saved('a', 'First'), saved('b', 'Second')],
        total: 2,
        page: 1,
        pageSize: 200,
      },
    }),
  );
  const ask = async (name: string) => {
    await line(page, unit.name)
      .getByRole('button', { name: /^Actions for/ })
      .click();
    const menu = page.getByRole('dialog');
    await menu.getByRole('button', { name: 'Commands' }).click();
    await menu.getByRole('button', { name }).click();
    const check = page.getByRole('dialog', { name: `${name} on ${unit.name}?` });
    await expect(check).toBeVisible();
    return check;
  };
  return { unit, runs, ask };
}

const go = /^(Send|Queue)$/;

test("a cancelled command's answer is told and never reaches the next question", async ({
  page,
}) => {
  const { unit, runs, ask } = await stand(page);
  await page.goto('/');
  for (const refused of [true, false]) {
    const first = await ask('First');
    await first.getByRole('button', { name: go }).click();
    await expect.poll(() => runs.length).toBe(1);
    await first.getByRole('button', { name: 'Cancel' }).click();
    await expect(first).toHaveCount(0);

    const second = await ask('Second');
    await expect(second.getByRole('button', { name: go })).toBeEnabled();
    await runs
      .pop()!
      .fulfill(
        refused
          ? { status: 409, json: { error: 'not today' } }
          : { json: { targets: [{ compatible: true, state: 'queued' }] } },
      );
    if (refused) await expect(page.getByText(`First, ${unit.name}: not today`)).toBeVisible();
    else
      await expect(
        page.getByText(`First, ${unit.name}: Queued until the device is online.`),
      ).toBeVisible();
    await expect(second).toBeVisible();
    await expect(second.getByText('not today')).toHaveCount(0);
    await second.getByRole('button', { name: 'Cancel' }).click();
    await expect(second).toHaveCount(0);
  }
  expect(runs).toEqual([]);
});

test('a question stays when its unit leaves the list, and a refusal is shown in it', async ({
  page,
}) => {
  const { unit, runs, ask } = await stand(page);
  let status = 'moving';
  await page.route('**/v1/vehicles', async (route) => {
    const answer = await route.fetch();
    const json = (await answer.json()) as Units;
    for (const one of json.vehicles)
      one.status = one.id === unit.id ? (status as 'moving') : 'moving';
    await route.fulfill({ response: answer, json });
  });
  await page.goto('/?status=moving');
  const check = await ask('First');
  await check.getByRole('button', { name: go }).click();
  await expect.poll(() => runs.length).toBe(1);
  status = 'stopped';
  await expect(
    page.getByRole('button', { name: unit.name, exact: true, includeHidden: true }),
  ).toHaveCount(0, { timeout: 30_000 });
  await runs.pop()!.fulfill({ status: 409, json: { error: 'not today' } });
  await expect(check.getByText('not today')).toBeVisible();
});

test('Escape closes what lies over the editor of the lines, then the editor', async ({ page }) => {
  const { unit, runs, ask } = await stand(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Customize lines' }).click();
  const editor = page.getByRole('region', { name: 'Customize lines', includeHidden: true });
  const check = await ask('First');
  await page.keyboard.press('Escape');
  await expect(check).toHaveCount(0);
  await expect(editor).toBeVisible();

  // Sending turns the pressed button off, and focus goes to the page.
  const sending = await ask('First');
  await sending.getByRole('button', { name: go }).click();
  await expect.poll(() => runs.length).toBe(1);
  await runs.pop()!.fulfill({ status: 409, json: { error: 'not today' } });
  await expect(sending.getByText('not today')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sending).toHaveCount(0);
  await expect(editor).toBeVisible();

  const actions = line(page, unit.name).getByRole('button', { name: /^Actions for/ });
  await expect(actions).toBeFocused();
  await actions.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('going back to a unit with a menu open leaves the page in use', async ({ page }) => {
    const { unit } = await stand(page);
    await page.goto('/');
    const row = line(page, unit.name);
    await row.getByRole('button', { name: unit.name, exact: true }).tap();
    await expect(page).toHaveURL(/unit=/);
    await page.getByRole('button', { name: 'Units', exact: true }).tap();
    await expect(page).not.toHaveURL(/unit=/);
    await row.getByRole('button', { name: /^Actions for/ }).tap();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/unit=/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Units', exact: true }).tap();
    await expect(page).not.toHaveURL(/unit=/);
  });
});
