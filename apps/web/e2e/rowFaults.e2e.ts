// Refused channel and form saves: the optimistic channel rolls back, quick saves settle in
// order, and a refused rename keeps the dialog open with the server's message.
import { expect, type Page, test } from '@playwright/test';
import type { Unit } from '@routly/contract';
import { read } from './read.ts';

const stamp = () => Math.random().toString(36).slice(2, 8);

async function makeUnit(page: Page): Promise<Unit> {
  const tag = stamp().toUpperCase().padStart(9, '0');
  const made = await page.request.post('/v1/vehicles', {
    data: {
      name: `Channel probe ${tag}`,
      ident: `${tag}2`,
      protocol: 'n9m',
      cameraChannels: 2,
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  return (await made.json()) as Unit;
}

test('a refused channel save leaves the row and the next channel save clean', async ({ page }) => {
  const unit = await makeUnit(page);
  const path = `/v1/vehicles/${unit.id}`;
  try {
    const before = await read<Unit>(page, path);
    expect(before.channels.length).toBeGreaterThanOrEqual(2);
    const first = before.channels[0]?.name ?? '';
    await page.goto(`/units/${unit.id}?tab=settings`);

    await page.route(`**${path}`, (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 400, json: { error: 'Channel refused in test' } })
        : route.continue(),
    );
    const firstRow = page.getByRole('button', { name: /^Channel 1/ });
    await firstRow.click();
    const dialog = page.getByRole('dialog', { name: 'Channel 1', exact: true });
    const field = dialog.getByRole('textbox', { name: 'Channel 1 name' });
    await field.fill('Leaked');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(firstRow).toContainText(first);
    await expect(firstRow).not.toContainText('Leaked');

    await page.unroute(`**${path}`);
    const secondRow = page.getByRole('button', { name: /^Channel 2/ });
    await secondRow.click();
    const second = page.getByRole('dialog', { name: 'Channel 2', exact: true });
    await second.getByRole('textbox', { name: 'Channel 2 name' }).fill('Cabin');
    const sent = page.waitForRequest((r) => r.url().endsWith(path) && r.method() === 'PATCH');
    await second.getByRole('button', { name: 'Save', exact: true }).click();
    const body = (await sent).postDataJSON() as { channels: { name: string }[] };
    expect(body.channels[0]?.name).toBe(first);
    expect(body.channels[1]?.name).toBe('Cabin');
    await expect(second).toBeHidden();
    await expect(secondRow).toContainText('Cabin');
  } finally {
    await page.unroute(`**${path}`);
    await page.request.delete(path);
  }
});

test('two quick channel saves settle in order and keep each other', async ({ page }) => {
  const unit = await makeUnit(page);
  const path = `/v1/vehicles/${unit.id}`;
  try {
    const before = await read<Unit>(page, path);
    const first = before.channels[0]?.name ?? '';
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let patches = 0;
    await page.route(`**${path}`, async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      patches += 1;
      if (patches === 1) {
        await gate;
        await route.fulfill({ status: 400, json: { error: 'First channel refused' } });
        return;
      }
      await route.continue();
    });
    await page.goto(`/units/${unit.id}?tab=settings`);
    const firstRow = page.getByRole('button', { name: /^Channel 1/ });
    await firstRow.click();
    const firstDialog = page.getByRole('dialog', { name: 'Channel 1', exact: true });
    await firstDialog.getByRole('textbox', { name: 'Channel 1 name' }).fill('Refused quick');
    await firstDialog.getByRole('button', { name: 'Save', exact: true }).click();
    // Leave the first save in flight, then save another channel at once.
    await firstDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(firstDialog).toBeHidden();
    const secondRow = page.getByRole('button', { name: /^Channel 2/ });
    await secondRow.click();
    const secondDialog = page.getByRole('dialog', { name: 'Channel 2', exact: true });
    await secondDialog.getByRole('textbox', { name: 'Channel 2 name' }).fill('Quick');
    const sent = page.waitForRequest(
      (r) =>
        r.url().endsWith(path) &&
        r.method() === 'PATCH' &&
        (r.postDataJSON() as { channels: { name: string }[] }).channels[1]?.name === 'Quick',
    );
    await secondDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(150);
    expect(patches).toBe(1);
    release();
    const second = (await sent).postDataJSON() as { channels: { name: string }[] };
    expect(second.channels[0]?.name).toBe(first);
    expect(second.channels[1]?.name).toBe('Quick');
    await expect(secondDialog).toBeHidden();
    await expect(firstRow).toContainText(first);
    await expect(secondRow).toContainText('Quick');
    const after = await read<Unit>(page, path);
    expect(after.channels[0]?.name).toBe(first);
    expect(after.channels[1]?.name).toBe('Quick');
  } finally {
    await page.unroute(`**${path}`);
    await page.request.delete(path);
  }
});

test('a refused sensor template name keeps the dialog open with the server message', async ({
  page,
}) => {
  await page.goto('/settings/templates/sensors/eh26');
  const row = page.getByRole('button', { name: /^Name/ });
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Name', exact: true });
  const field = dialog.getByRole('textbox', { name: 'Name', exact: true });
  const original = await field.inputValue();
  await page.route('**/v1/sensor-templates/eh26', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 400, json: { error: 'That template name is refused.' } })
      : route.continue(),
  );
  try {
    await field.fill('Refused template');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(field).toHaveValue('Refused template');
    await expect(dialog.getByRole('alert')).toContainText('That template name is refused.');
    await expect(page.getByText('That template name is refused.')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('That template name is refused.')).toHaveCount(0);
    await expect(row).toContainText(original);
  } finally {
    await page.unroute('**/v1/sensor-templates/eh26');
  }
});

test('a refused setting save keeps the dialog open with the server message', async ({ page }) => {
  await page.goto('/settings/general');
  const row = page.getByRole('button', { name: /^Name/ });
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Name', exact: true });
  const field = dialog.getByRole('textbox', { name: 'Name', exact: true });
  const original = await field.inputValue();
  await page.route('**/v1/settings', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 400, json: { error: 'That name is refused here.' } })
      : route.continue(),
  );
  try {
    await field.fill('Changed the organization');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(field).toHaveValue('Changed the organization');
    await expect(dialog.getByRole('alert')).toContainText('That name is refused here.');
    await expect(page.getByText('That name is refused here.')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('That name is refused here.')).toHaveCount(0);
    await expect(row).toContainText(original);
  } finally {
    await page.unroute('**/v1/settings');
  }
});

test('a template sensor saved offline shows the stored value and can be sent again', async ({
  page,
}) => {
  const made = await page.request.post('/v1/sensor-templates', {
    data: { name: `Offline ${stamp()}` },
  });
  const { id } = (await made.json()) as { id: string };
  try {
    await page.request.post(`/v1/sensor-templates/${id}/entries`, {
      data: { name: 'Fuel', type: 'custom', formulas: ['ain.0'], unit: 'L' },
    });
    await page.goto(`/settings/templates/sensors/${id}`);
    await page.getByRole('button', { name: /^Fuel/ }).click();
    const row = page.getByRole('region', { name: 'Fuel' }).getByRole('button', { name: /^Unit/ });
    await row.click();
    const dialog = page.getByRole('dialog', { name: 'Unit', exact: true });
    await dialog.getByRole('textbox').fill('gal');
    await page.route(/\/v1\/sensor-templates/, (route) => route.abort());
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await save.click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(row).toContainText('L');
    await expect(row).not.toContainText('gal');

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('gal');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.delete(`/v1/sensor-templates/${id}`);
  }
});

test('refused quiet hours keep the dialog open and the row as stored', async ({ page }) => {
  let refuse = true;
  await page.route('**/v1/auth/notifying', (route) =>
    refuse
      ? route.fulfill({ status: 500, json: { error: 'Quiet hours are refused here.' } })
      : route.continue(),
  );
  await page.goto('/settings/notifications');
  const row = page.getByRole('button', { name: /^Quiet hours/ });
  await expect(row).toContainText('Off');
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Quiet hours', exact: true });
  await dialog.getByRole('checkbox').first().press('Space');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(dialog.getByRole('alert')).toHaveText('Quiet hours are refused here.');
  await expect(row).toContainText('Off');

  refuse = false;
  try {
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('22:00');
    await page.reload();
    await expect(row).toContainText('22:00');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const { notifying } = await read<{ notifying: object }>(page, '/v1/auth/me');
    await page.request.put('/v1/auth/notifying', { data: { ...notifying, quiet: null } });
  }
});
