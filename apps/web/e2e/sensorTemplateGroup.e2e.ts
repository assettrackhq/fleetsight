import { expect, test } from '@playwright/test';
import type { SensorTemplate, SensorTemplates, UnitGroup, Units } from '@routly/contract';
import { read } from './read.ts';

type MadeUnit = Units['vehicles'][number];

test('a sensor template applies to a picked unit group', async ({ page }) => {
  // Its own units, so this cannot put a template on one another sensor journey expects to be empty.
  const units: Units['vehicles'] = [];
  let group: UnitGroup | undefined;
  let template: SensorTemplate | undefined;
  const stamp = Date.now().toString(36).toUpperCase().padStart(9, '0');
  try {
    for (const index of [0, 1]) {
      const made = await page.request.post('/v1/vehicles', {
        data: {
          name: `Template application ${stamp} ${index + 1}`,
          ident: `${stamp}${index}`,
          protocol: 'n9m',
          cameraChannels: 1,
        },
      });
      expect(made.ok(), await made.text()).toBe(true);
      units.push((await made.json()) as MadeUnit);
    }
    const made = await page.request.post('/v1/unit-groups', {
      data: { name: 'Template application group', unitIds: units.map((unit) => unit.id) },
    });
    expect(made.ok()).toBe(true);
    group = (await made.json()) as UnitGroup;
    // A sensor no new unit starts with, so what the group loses is this test's own.
    const own = `Tank ${stamp}`;
    const created = await page.request.post('/v1/sensor-templates', {
      data: { name: `Template application ${stamp}` },
    });
    expect(created.ok(), await created.text()).toBe(true);
    template = (await created.json()) as SensorTemplate;
    const entry = await page.request.post(`/v1/sensor-templates/${template.id}/entries`, {
      data: { name: own, type: 'custom', formulas: ['ain.0'] },
    });
    expect(entry.ok(), await entry.text()).toBe(true);
    const kept = await page.request.post(`/v1/vehicles/${units[0].id}/sensors/config`, {
      data: { name: own, type: 'custom', formula: 'ain.1 * 2' },
    });
    expect(kept.ok(), await kept.text()).toBe(true);

    await page.goto(`/settings/templates/sensors/${template.id}`);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Apply to a unit group', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /to a unit group/ });
    await expect(dialog.getByRole('heading', { name: /to a unit group/ })).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Apply to group', exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('button', { name: /^Group/ }).click();
    await page.getByRole('button', { name: group.name, exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Apply to group', exact: true })).toBeEnabled();

    // Only a sensor of its own is lost, and only the first unit has one.
    await expect(dialog.getByText(`Removes ${own} on 1 unit.`, { exact: true })).toBeVisible();

    // Removing a single group's chip clears it; picking the same group again works after that.
    await dialog.getByRole('button', { name: /^Group/ }).click();
    await page.getByRole('button', { name: `Remove ${group.name}`, exact: true }).click();
    await expect(
      dialog.getByRole('button', { name: 'Apply to group', exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('button', { name: /^Group/ }).click();
    await page.getByRole('button', { name: group.name, exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Apply to group', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Apply to group', exact: true }).click();
    await expect(dialog).toBeHidden();

    for (const unit of units) {
      const config = await read<{ template: { id: string } | null }>(
        page,
        `/v1/vehicles/${unit.id}/sensors/config`,
      );
      expect(config.template?.id).toBe(template.id);
    }
  } finally {
    if (group) await page.request.delete(`/v1/unit-groups/${group.id}`);
    for (const unit of units) await page.request.delete(`/v1/vehicles/${unit.id}`);
    if (template) await page.request.delete(`/v1/sensor-templates/${template.id}`);
  }
});

test('a group is not put on a template before what it loses is known', async ({ page }) => {
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: 'Template check group', unitIds: [] },
  });
  const group = (await made.json()) as UnitGroup;
  try {
    const { templates } = await read<SensorTemplates>(page, '/v1/sensor-templates');
    let fails = true;
    await page.route(`**/apply?groupId=${group.id}`, (route) =>
      fails ? route.fulfill({ status: 500, json: { error: 'Check failed' } }) : route.continue(),
    );
    await page.goto(`/settings/templates/sensors/${templates[0].id}`);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Apply to a unit group', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /to a unit group/ });
    await dialog.getByRole('button', { name: /^Group/ }).click();
    await page.getByRole('button', { name: group.name, exact: true }).click();
    const apply = dialog.getByRole('button', { name: 'Apply to group', exact: true });
    await expect(dialog.getByText('Check failed')).toBeVisible();
    await expect(apply).toBeDisabled();

    fails = false;
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(apply).toBeEnabled();
    await expect(dialog.getByText(/^Removes/)).toHaveCount(0);
  } finally {
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});
