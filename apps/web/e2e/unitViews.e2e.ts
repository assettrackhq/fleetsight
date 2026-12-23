// Views of a unit: one made on a unit's page for its group is a tab on the group's other units only.
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

type Fleet = { vehicles: { id: string; name: string }[] };

test('a view made for a group is a tab on every unit of that group', async ({ page }) => {
  const { vehicles } = await read<Fleet>(page, '/v1/vehicles');
  const [a, b, outside] = vehicles;
  if (!a || !b || !outside) throw new Error('the demo fleet has three units');
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: 'View group', unitIds: [a.id, b.id] },
  });
  const group = (await made.json()) as { id: string };
  const tab = page.getByRole('button', { name: 'Loading bay', exact: true });
  const standard = page.getByRole('button', { name: 'Standard', exact: true });
  try {
    await page.goto(`/units/${a.id}`);
    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('button', { name: 'New view', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Loading bay');
    await page.getByRole('combobox', { name: 'Shown on' }).click();
    await page.getByRole('option', { name: 'View group' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
    await expect(tab).toBeVisible();

    await page.goto(`/units/${b.id}`);
    await expect(tab).toBeVisible();
    await page.goto(`/units/${outside.id}`);
    await expect(standard).toBeVisible();
    await expect(tab).toBeHidden();

    await page.goto('/objects/units/views');
    await expect(page.getByRole('button', { name: 'Loading bay · View group' })).toBeVisible();
  } finally {
    await page.request.put('/v1/unit-views', { data: { views: [] } });
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});
