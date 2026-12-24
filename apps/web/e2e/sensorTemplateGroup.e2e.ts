import { expect, test } from '@playwright/test';
import type { SensorTemplates, UnitGroup, Units } from '@routly/contract';
import { read } from './read.ts';

type MadeUnit = Units['vehicles'][number];

test('a sensor template applies to a picked unit group', async ({ page }) => {
  // Its own units, so this cannot put a template on one another sensor journey expects to be empty.
  const units: Units['vehicles'] = [];
  let group: UnitGroup | undefined;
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
    const { templates } = await read<SensorTemplates>(page, '/v1/sensor-templates');
    const template = templates[0];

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
  }
});
