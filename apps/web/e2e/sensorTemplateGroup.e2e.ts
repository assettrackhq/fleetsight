import { expect, test } from '@playwright/test';
import type { SensorTemplates, UnitGroup, Units } from '@routly/contract';
import { read } from './read.ts';

test('a sensor template applies to a picked unit group', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const [first, second] = vehicles;
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: 'Template application group', unitIds: [first.id, second.id] },
  });
  expect(made.ok()).toBe(true);
  const group = (await made.json()) as UnitGroup;
  const { templates } = await read<SensorTemplates>(page, '/v1/sensor-templates');
  const template = templates[0];

  await page.goto(`/settings/templates/sensors/${template.id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Apply to a unit group', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /to a unit group/ });
  await expect(dialog.getByRole('heading', { name: /to a unit group/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply to group', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: /^Group/ }).click();
  await page.getByRole('button', { name: group.name, exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Apply to group', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply to group', exact: true }).click();
  await expect(dialog).toBeHidden();

  for (const unit of [first, second]) {
    const config = await read<{ template: { id: string } | null }>(
      page,
      `/v1/vehicles/${unit.id}/sensors/config`,
    );
    expect(config.template?.id).toBe(template.id);
  }
});
