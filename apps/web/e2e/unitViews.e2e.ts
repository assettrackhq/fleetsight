// Views of a unit: one made on a unit's page for its group is a tab on the group's other units only.
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

type Fleet = { vehicles: { id: string; name: string }[] };
type Views = { views: { id: string; version: number; name: string }[] };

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
    const { views } = await read<Views>(page, '/v1/unit-views');
    await page.request.put('/v1/unit-views', {
      data: {
        views: [],
        removed: views
          .filter((v) => v.name === 'Loading bay')
          .map(({ id, version }) => ({ id, version })),
      },
    });
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});

test('a save over a newer version of a view is refused and keeps the draft', async ({ page }) => {
  const id = `conflict-${Date.now().toString(36)}`;
  try {
    await page.request.put('/v1/unit-views', {
      data: { views: [{ id, version: 0, name: 'Shared view', cards: [] }] },
    });
    await page.goto('/objects/units/views');
    await page.getByRole('button', { name: 'Shared view', exact: true }).click();
    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('button', { name: 'Edit view', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('My draft');
    // Somebody else saves the same view while this draft is open.
    await page.request.put('/v1/unit-views', {
      data: { views: [{ id, version: 1, name: 'Theirs', cards: [] }] },
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('changed since you opened it');
    await expect(name).toHaveValue('My draft');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Theirs', exact: true })).toBeVisible();
  } finally {
    const { views } = await read<Views>(page, '/v1/unit-views');
    const mine = views.find((v) => v.id === id);
    if (mine)
      await page.request.put('/v1/unit-views', {
        data: { views: [], removed: [{ id, version: mine.version }] },
      });
  }
});
