import { expect, test } from '@playwright/test';
import type { CommandTemplateRun, UnitGroup, Units } from '@routly/contract';

/** Evidence is captured in CI; the same scenario also proves the real HTTP integration. */
test('command templates edit, run on one unit and keep a partial group result', async ({
  page,
}, testInfo) => {
  test.slow();
  const stamp = Date.now().toString(36);
  const name = `Output template ${stamp}`;
  const units: Units['vehicles'] = [];
  let group: UnitGroup | undefined;
  let templateId: string | undefined;
  let revision = 1;
  const capture = async (label: string, width: 1280 | 375) => {
    await page.setViewportSize({ width, height: 900 });
    const path = testInfo.outputPath(`command-templates-${width}-${label}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(`command-templates-${width}-${label}`, {
      path,
      contentType: 'image/png',
    });
  };
  const choose = async (label: string, option: string) => {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  try {
    await page.goto('/settings/templates/commands/new');
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await page.getByRole('textbox', { name: 'Device model', exact: true }).fill('FMB tracker');
    await choose('Device protocol', 'teltonika');
    await choose('Command name', 'Switch output');
    await capture('create', 1280);
    await capture('create', 375);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/templates\/commands\/[^/]+$/);
    templateId = page.url().split('/').at(-1);
    if (!templateId) throw new Error('The new template has no id');
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(`${name} revised`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    revision += 1;
    await expect(page.getByText('Revision: 2', { exact: false })).toBeVisible();
    await capture('edit', 1280);
    await capture('edit', 375);

    for (let index = 0; index < 5; index++) {
      const incompatible = index === 0;
      const made = await page.request.post('/v1/vehicles', {
        data: {
          name: incompatible ? `Profile refusal ${stamp}` : `Teltonika target ${stamp} ${index}`,
          ident: String(861702000000000 + (Date.now() % 1000000) * 10 + index),
          protocol: 'teltonika',
          model: incompatible ? 'Other tracker' : 'FMB tracker',
        },
      });
      expect(made.ok(), await made.text()).toBe(true);
      units.push((await made.json()) as Units['vehicles'][number]);
    }
    const madeGroup = await page.request.post('/v1/unit-groups', {
      data: { name: `Output group ${stamp}`, unitIds: units.map((unit) => unit.id) },
    });
    expect(madeGroup.ok(), await madeGroup.text()).toBe(true);
    group = (await madeGroup.json()) as UnitGroup;

    await page.goto(`/units/${units[0].id}?tab=commands`);
    await choose(
      'Choose a command template',
      `${name} revised · output.set · teltonika · FMB tracker`,
    );
    await expect(
      page.getByText('This template belongs to another device model.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run template', exact: true })).toBeDisabled();
    await capture('single-unit-profile-refusal', 1280);
    await capture('single-unit-profile-refusal', 375);

    await page.goto(`/units/${units[1].id}?tab=commands`);
    await choose(
      'Choose a command template',
      `${name} revised · output.set · teltonika · FMB tracker`,
    );
    await page.getByRole('button', { name: 'Run template', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run the saved command?' });
    const single = page.waitForResponse((response) =>
      response.url().endsWith(`/commands/templates/${templateId}/run`),
    );
    await dialog.getByRole('button', { name: 'Run template', exact: true }).click();
    expect(((await (await single).json()) as CommandTemplateRun).targets).toHaveLength(1);
    await expect(dialog).toHaveCount(0);
    await capture('single-unit-result', 1280);
    await capture('single-unit-result', 375);

    await page.goto(`/settings/templates/commands/${templateId}`);
    await page.getByRole('button', { name: 'Run template', exact: true }).click();
    const groupDialog = page.getByRole('dialog', { name: 'Run the saved command?' });
    await groupDialog.getByRole('combobox', { name: 'Target', exact: true }).click();
    await page.getByRole('option', { name: 'Unit group', exact: true }).click();
    await groupDialog.getByRole('combobox', { name: 'Unit group', exact: true }).click();
    await page.getByRole('option', { name: group.name, exact: true }).click();
    await groupDialog.getByRole('button', { name: 'Run template', exact: true }).click();
    await expect(groupDialog).toHaveCount(0);
    const outcome = page.getByRole('region', { name: `${name} revised · revision ${revision}` });
    await expect(outcome.getByText('5', { exact: false }).first()).toBeVisible();
    await expect(outcome.getByText(`Profile refusal ${stamp}`, { exact: true })).toBeVisible();
    await expect(outcome.getByText('Refused', { exact: true })).toBeVisible();
    await expect(outcome.getByText('No command was sent', { exact: false })).toBeVisible();
    await expect(outcome.getByText('Queued', { exact: true })).toHaveCount(4);
    await capture('partial-group', 1280);
    await capture('partial-group', 375);
    const retry = outcome.getByRole('button', { name: 'Try again', exact: true });
    await retry.click();
    await expect(retry).toBeEnabled();
    await capture('refreshed-group', 1280);
    await capture('refreshed-group', 375);
  } finally {
    if (templateId) {
      await page.request.delete(`/v1/commands/templates/${templateId}`, { data: { revision } });
    }
    if (group) await page.request.delete(`/v1/unit-groups/${group.id}`);
    for (const unit of units) await page.request.delete(`/v1/vehicles/${unit.id}`);
  }
});
