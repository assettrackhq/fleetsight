// A unit line's ⚡: who is offered what, and that no command leaves without a yes. Commands are
// answered here, so nothing is sent to a device.
import { expect, type Page, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { line } from './line.ts';
import { read } from './read.ts';

const as = (page: Page, role: string) =>
  page.route('**/v1/auth/me', async (route) => {
    const answer = await route.fetch();
    const json = await answer.json();
    await route.fulfill({ response: answer, json: { ...json, role } });
  });

test('a saved command asks first, from Cancel, and says Queue for a unit that is offline', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const [unit, other] = vehicles;
  const ran: unknown[] = [];
  await page.route('**/v1/vehicles', async (route) => {
    const answer = await route.fetch();
    const json = (await answer.json()) as Units;
    for (const one of json.vehicles) {
      one.connected = false;
      if (one.id === other!.id) one.model = 'one nothing is saved for';
    }
    await route.fulfill({ response: answer, json });
  });
  await page.route('**/v1/commands/templates/*/run', (route) => {
    ran.push(route.request().postDataJSON());
    return route.fulfill({ json: { targets: [{ compatible: true, state: 'queued' }] } });
  });
  // Two pages of saved commands: the one that fits is on the second.
  await page.route('**/v1/commands/templates?*', (route) => {
    const second = route.request().url().includes('&page=2');
    const one = (id: string, name: string, profile: string) => ({
      id,
      name,
      profile,
      command: 'config.get',
      properties: { keys: ['0x0029'] },
      protocol: unit!.protocol ?? unit!.expectedProtocol,
      revision: 3,
    });
    return route.fulfill({
      json: {
        templates: second
          ? [one('b', 'Far down the list', unit!.model)]
          : [one('a', 'Another model', 'no such model')],
        total: 2,
        page: second ? 2 : 1,
        pageSize: 1,
      },
    });
  });
  await page.goto('/');
  const actions = (name: string) =>
    line(page, name).getByRole('button', { name: `Actions for ${name}` });
  const menu = page.getByRole('dialog');
  await actions(unit!.name).click();
  await menu.getByRole('button', { name: 'Commands' }).click();
  await expect(menu.getByRole('button', { name: 'Far down the list' })).toBeVisible();
  await expect(menu.getByText('Another model')).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Manage commands' })).toBeVisible();

  await menu.getByRole('button', { name: 'Far down the list' }).click();
  const check = page.getByRole('dialog', { name: `Far down the list on ${unit!.name}?` });
  await expect(check.getByText('0x0029')).toBeVisible();
  await expect(check.getByText(/waits in the queue/)).toBeVisible();
  await expect(check.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(check).toHaveCount(0);
  await expect(actions(unit!.name)).toBeFocused();
  expect(ran).toEqual([]);

  await actions(unit!.name).click();
  await menu.getByRole('button', { name: 'Commands' }).click();
  await menu.getByRole('button', { name: 'Far down the list' }).click();
  await check.getByRole('button', { name: 'Queue' }).click();
  await expect(check).toHaveCount(0);
  expect(ran).toEqual([{ kind: 'unit', unitId: unit!.id, revision: 3 }]);

  await actions(other!.name).click();
  await menu.getByRole('button', { name: 'Commands' }).click();
  await expect(menu.getByText('No commands for this unit')).toBeVisible();
});

test('a unit goes in and out of a group by itself', async ({ page }) => {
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
    await page.goto('/');
    await line(page, unit!.name)
      .getByRole('button', { name: /^Actions for/ })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Unit groups' }).click();
    const box = page.getByRole('checkbox', { name: group.name });
    await box.click();
    await expect(box).toBeChecked();
    expect(await members()).toHaveLength(2);
    await box.click();
    await expect(box).not.toBeChecked();
    expect(await members()).toEqual([other!.id]);
  } finally {
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});

test('an operator is offered commands and no groups, a viewer no button at all', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  await as(page, 'operator');
  await page.goto('/');
  const row = line(page, vehicles[0]!.name);
  await row.getByRole('button', { name: /^Actions for/ }).click();
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: 'Commands' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Unit groups' })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Commands' }).click();
  await expect(menu.getByRole('link', { name: 'Manage commands' })).toBeVisible();

  await page.unroute('**/v1/auth/me');
  await as(page, 'viewer');
  await page.goto('/');
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: /^Actions for/ })).toHaveCount(0);
});
