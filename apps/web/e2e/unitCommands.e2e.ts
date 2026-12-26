// The Commands pane and the groups of an opened unit: who is offered what, that no command leaves
// without a yes, and that one command's answer never reaches the question about another. Runs are
// answered here, so nothing is sent to a device.
import { expect, type Page, type Route, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { line } from './line.ts';
import { read } from './read.ts';

const as = (page: Page, role: string) =>
  page.route('**/v1/auth/me', async (route) => {
    const answer = await route.fetch();
    const json = await answer.json();
    await route.fulfill({ response: answer, json: { ...json, role } });
  });

/** Two saved commands that fit the first unit, on two pages, and one for another model; a run waits
 *  in `runs` until the test answers it. */
async function stand(page: Page) {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  const runs: Route[] = [];
  const saved = (id: string, name: string, profile = unit.model) => ({
    id,
    name,
    profile,
    command: 'config.get',
    properties: { keys: ['0x0029'] },
    protocol: unit.protocol ?? unit.expectedProtocol,
    revision: 3,
  });
  await page.route('**/v1/commands/templates/*/run', (route) => void runs.push(route));
  await page.route('**/v1/commands/templates?*', (route) => {
    const second = route.request().url().includes('&page=2');
    return route.fulfill({
      json: {
        templates: second
          ? [saved('b', 'Second')]
          : [saved('a', 'First'), saved('x', 'Another model', 'no such model')],
        total: 3,
        page: second ? 2 : 1,
        pageSize: 2,
      },
    });
  });
  const send = (name: string) =>
    page.getByRole('button', { name: new RegExp(`^${name} — (Send|Queue)$`) });
  const ask = async (name: string) => {
    await send(name).click();
    const check = page.getByRole('dialog', { name: `${name} on ${unit.name}?` });
    await expect(check).toBeVisible();
    return check;
  };
  return { unit, runs, send, ask, pane: `/?unit=${unit.id}&module=commands` };
}

const go = /^(Send|Queue)$/;

test("the card's Commands row opens the pane, and its title the unit's own tab", async ({
  page,
}) => {
  const { unit, send } = await stand(page);
  await page.goto('/');
  await line(page, unit.name).getByRole('button', { name: unit.name, exact: true }).click();
  await page.getByRole('button', { name: /^Commands/ }).click();
  await expect(page).toHaveURL(/module=commands/);
  await expect(send('First')).toBeVisible();
  await expect(send('Second')).toBeVisible();
  await expect(page.getByText('Another model')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await page.getByRole('link', { name: /^Commands/ }).click();
  await expect(page).toHaveURL(new RegExp(`/units/${unit.id}\\?tab=commands$`));
});

test('a command asks first, from Cancel, and says Queue for a unit that is offline', async ({
  page,
}) => {
  const { unit, runs, send, ask, pane } = await stand(page);
  await page.route('**/v1/vehicles', async (route) => {
    const answer = await route.fetch();
    const json = (await answer.json()) as Units;
    for (const one of json.vehicles) one.connected = false;
    await route.fulfill({ response: answer, json });
  });
  let histories = 0;
  page.on('request', (r) => {
    if (r.url().includes(`/vehicles/${unit.id}/commands?`)) histories += 1;
  });
  await page.goto(pane);
  const check = await ask('Second');
  await expect(check.getByText('0x0029')).toBeVisible();
  await expect(check.getByText(/waits in the queue/)).toBeVisible();
  await expect(check.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(check).toHaveCount(0);
  await expect(send('Second')).toBeFocused();
  expect(runs).toEqual([]);

  await ask('Second');
  await check.getByRole('button', { name: 'Queue' }).click();
  await expect.poll(() => runs.length).toBe(1);
  const run = runs.pop()!;
  expect(run.request().postDataJSON()).toEqual({ kind: 'unit', unitId: unit.id, revision: 3 });
  const before = histories;
  await run.fulfill({ json: { targets: [{ compatible: true, state: 'queued' }] } });
  await expect(check).toHaveCount(0);
  // What was just sent is looked for in the history at once.
  await expect.poll(() => histories, { timeout: 3_000 }).toBeGreaterThan(before);
});

test("a cancelled command's answer is told and never reaches the next question", async ({
  page,
}) => {
  const { unit, runs, ask, pane } = await stand(page);
  await page.goto(pane);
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
    await expect(
      page.getByText(
        `First, ${unit.name}: ${refused ? 'not today' : 'Queued until the device is online.'}`,
      ),
    ).toBeVisible();
    await expect(second).toBeVisible();
    await expect(second.getByText('not today')).toHaveCount(0);
    await second.getByRole('button', { name: 'Cancel' }).click();
    await expect(second).toHaveCount(0);
  }
  expect(runs).toEqual([]);
});

test('a refusal is shown in the question, and Escape closes that before the pane', async ({
  page,
}) => {
  const { runs, ask, pane } = await stand(page);
  let lists = 0;
  page.on('request', (r) => {
    if (r.url().includes('/commands/templates?')) lists += 1;
  });
  await page.goto(pane);
  const check = await ask('First');
  await check.getByRole('button', { name: go }).click();
  await expect.poll(() => runs.length).toBe(1);
  const before = lists;
  // Another order took its place: it never reached the device, so nobody is told that it did.
  await runs.pop()!.fulfill({ json: { targets: [{ compatible: true, state: 'cancelled' }] } });
  await expect(check.getByText('The command did not go through. Try again.')).toBeVisible();
  // It may have been changed meanwhile: the next question is about the command as it is now.
  await expect.poll(() => lists).toBeGreaterThan(before);
  await page.keyboard.press('Escape');
  await expect(check).toHaveCount(0);
  await expect(page).toHaveURL(/module=commands/);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/module=/);
});

test('a unit goes in and out of a group by itself, from its card', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const [unit, other] = vehicles;
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: `Lines ${Date.now()}`, unitIds: [other!.id] },
  });
  const group = (await made.json()) as { id: string; name: string };
  const members = async () =>
    (
      await read<{ groups: { id: string; unitIds: string[] }[] }>(page, '/v1/unit-groups')
    ).groups.find((one) => one.id === group.id)?.unitIds;
  try {
    await page.goto(`/?unit=${unit!.id}`);
    const more = page.getByRole('button', { name: 'More', exact: true });
    await more.click();
    await page.getByRole('button', { name: 'Unit groups' }).click();
    const box = page.getByRole('checkbox', { name: group.name });
    await box.click();
    await expect(box).toBeChecked();
    expect(await members()).toHaveLength(2);
    await box.click();
    await expect(box).not.toBeChecked();
    expect(await members()).toEqual([other!.id]);
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(page).toHaveURL(/unit=/);
  } finally {
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});

test('an operator has Commands and no groups, a viewer neither, by link too', async ({ page }) => {
  const { unit, send, pane } = await stand(page);
  const more = page.getByRole('button', { name: 'More', exact: true });
  await as(page, 'operator');
  await page.goto(`/?unit=${unit.id}`);
  await expect(page.getByRole('button', { name: /^Commands/ })).toBeVisible();
  await more.click();
  await expect(page.getByRole('button', { name: 'Edit chips' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unit groups' })).toHaveCount(0);

  await page.unroute('**/v1/auth/me');
  await as(page, 'viewer');
  await page.goto(pane);
  await expect(page).not.toHaveURL(/module=/);
  await expect(page.getByRole('button', { name: /^Info/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Commands/ })).toHaveCount(0);
  await expect(send('First')).toHaveCount(0);
  await more.click();
  await expect(page.getByRole('checkbox', { name: 'Commands' })).toHaveCount(0);
});
