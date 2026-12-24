// Views of a unit: one made on a unit's page for its group is a tab on the group's other units only.
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

type Fleet = { vehicles: { id: string; name: string }[] };
type Views = { views: { id: string; version: number; name: string }[]; deleted: unknown[] };

test('a view made for a group is a tab on every unit of that group', async ({ page }) => {
  const { vehicles } = await read<Fleet>(page, '/v1/vehicles');
  const [a, b, outside] = vehicles;
  if (!a || !b || !outside) throw new Error('the demo fleet has three units');
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: 'View group', unitIds: [a.id, b.id] },
  });
  const group = (await made.json()) as { id: string };
  const tab = page.getByRole('button', { name: 'Loading bay · View group', exact: true });
  const standard = page.getByRole('button', { name: 'Standard · All units', exact: true });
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
    await page.getByRole('button', { name: 'Shared view · All units', exact: true }).click();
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
    await expect(
      page.getByRole('button', { name: 'Theirs · All units', exact: true }),
    ).toBeVisible();
  } finally {
    const { views } = await read<Views>(page, '/v1/unit-views');
    const mine = views.find((v) => v.id === id);
    if (mine)
      await page.request.put('/v1/unit-views', {
        data: { views: [], removed: [{ id, version: mine.version }] },
      });
  }
});

test('a deleted view says who loses it and comes back from the Settings menu', async ({ page }) => {
  const id = `restore-${Date.now().toString(36)}`;
  const name = `Restore ${id}`;
  try {
    await page.request.put('/v1/unit-views', {
      data: { views: [{ id, version: 0, name, cards: [] }] },
    });
    await page.goto('/objects/units/views');
    await page.getByRole('button', { name: `${name} · All units`, exact: true }).click();
    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(
      page.getByText('Every unit loses this view. It can be restored from the Settings menu.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Delete it', exact: true }).click();
    await expect(
      page.getByRole('button', { name: `${name} · All units`, exact: true }),
    ).toBeHidden();

    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('button', { name: 'Deleted views', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const row = dialog.getByRole('listitem').filter({ hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByText('All units', { exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: `${name} is restored` })).toBeVisible();
    await expect(
      page.getByRole('button', { name: `${name} · All units`, exact: true }),
    ).toBeVisible();
  } finally {
    const { views } = await read<Views>(page, '/v1/unit-views');
    const mine = views.find((v) => v.id === id);
    if (mine)
      await page.request.put('/v1/unit-views', {
        data: { views: [], removed: [{ id, version: mine.version }] },
      });
  }
});

test('a refused delete does not hide the warning the next time it is asked', async ({ page }) => {
  const id = `refused-${Date.now().toString(36)}`;
  const warning = 'Every unit loses this view.';
  try {
    await page.request.put('/v1/unit-views', {
      data: { views: [{ id, version: 0, name: 'Refused view', cards: [] }] },
    });
    await page.goto('/objects/units/views');
    await page.getByRole('button', { name: 'Refused view · All units', exact: true }).click();
    await page.route('**/v1/unit-views', (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill({ status: 400, json: { error: 'Views are refused here.' } })
        : route.continue(),
    );
    const dialog = page.getByRole('dialog', { name: 'Delete Refused view?' });
    const ask = async () => {
      await page.getByTitle('Settings', { exact: true }).click();
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(dialog).toContainText(warning);
    };
    await ask();
    await dialog.getByRole('button', { name: 'Delete it', exact: true }).click();
    await expect(dialog).toContainText('Views are refused here.');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Views are refused here.')).toHaveCount(0);
    await ask();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

    // A refused save of the view is not the delete's error either.
    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('button', { name: 'Edit view', exact: true }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Views are refused here.')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await ask();
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.put('/v1/unit-views', {
      data: { views: [], removed: [{ id, version: 1 }] },
    });
  }
});

test('the delete confirmation names the group or unit that loses the view', async ({ page }) => {
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: 'Confirm group', unitIds: [] },
  });
  const group = (await made.json()) as { id: string };
  const { vehicles } = await read<Fleet>(page, '/v1/vehicles');
  const first = vehicles[0];
  if (!first) throw new Error('the demo fleet has a unit');
  const stamp = Date.now().toString(36);
  const ids = [`group-${stamp}`, `unit-${stamp}`];
  try {
    await page.request.put('/v1/unit-views', {
      data: {
        views: [
          {
            id: ids[0],
            version: 0,
            name: `Group view ${stamp}`,
            cards: [],
            shownOn: { groupId: group.id },
          },
          {
            id: ids[1],
            version: 0,
            name: `Unit view ${stamp}`,
            cards: [],
            shownOn: { unitId: first.id },
          },
        ],
      },
    });
    await page.goto('/objects/units/views');
    const cases = [
      [
        `Group view ${stamp} · Confirm group`,
        'Every unit in Confirm group loses this view. It can be restored from the Settings menu.',
      ],
      [
        `Unit view ${stamp} · ${first.name}`,
        `${first.name} loses this view. It can be restored from the Settings menu.`,
      ],
    ];
    for (const [tab, body] of cases) {
      await page.getByRole('button', { name: tab, exact: true }).click();
      await page.getByTitle('Settings', { exact: true }).click();
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(page.getByText(body)).toBeVisible();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
    }
  } finally {
    const { views } = await read<Views>(page, '/v1/unit-views');
    await page.request.put('/v1/unit-views', {
      data: {
        views: [],
        removed: views
          .filter((v) => ids.includes(v.id))
          .map(({ id, version }) => ({ id, version })),
      },
    });
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});

test('a group that did not load is not called deleted', async ({ page }) => {
  const made = await page.request.post('/v1/unit-groups', {
    data: { name: 'Unloaded group', unitIds: [] },
  });
  const group = (await made.json()) as { id: string };
  const id = `unloaded-${Date.now().toString(36)}`;
  try {
    await page.request.put('/v1/unit-views', {
      data: {
        views: [{ id, version: 0, name: 'Bay', cards: [], shownOn: { groupId: group.id } }],
      },
    });
    await page.route('**/v1/unit-groups', (route) =>
      route.fulfill({ status: 500, json: { error: 'Groups are down.' } }),
    );
    await page.goto('/objects/units/views');
    await page.getByRole('button', { name: 'Bay · Unit group', exact: true }).click();
    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText(
      "Every unit in the view's group loses it.",
    );
    await expect(page.getByText('Deleted group')).toHaveCount(0);

    // Once the list is there without it, the group is gone.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.delete(`/v1/unit-groups/${group.id}`);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Bay · Deleted group' })).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.put('/v1/unit-views', {
      data: { views: [], removed: [{ id, version: 1 }] },
    });
    await page.request.delete(`/v1/unit-groups/${group.id}`);
  }
});
