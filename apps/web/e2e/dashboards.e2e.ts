import { expect, test } from '@playwright/test';
import type { Dashboard } from '@routly/contract';

test('a dashboard is made from a template', async ({ page }) => {
  await page.goto('/dashboards/templates');
  const made = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
  await page.getByRole('button', { name: 'Use it' }).first().click();
  const { id, name } = (await (await made).json()) as Dashboard;

  await expect(page).toHaveURL(new RegExp(`/dashboards/${id}(\\?|$)`));
  await expect(page.getByText(name).first()).toBeVisible();
});

test('a save over a newer version is refused, keeps the draft and reloads the server copy', async ({
  page,
}) => {
  const made = await page.request.post('/v1/dashboards', {
    data: { name: 'Shared board', definition: { cards: [] } },
  });
  const created = (await made.json()) as Dashboard;
  try {
    await page.goto(`/dashboards/${created.id}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('My draft');
    // Somebody else saves the same board while this draft is open.
    const theirs = await page.request.patch(`/v1/dashboards/${created.id}`, {
      data: { name: 'Theirs', version: created.version },
    });
    expect(theirs.ok()).toBe(true);

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('changed since you opened it');
    await expect(name).toHaveValue('My draft');

    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(name).toHaveValue('Theirs');
    await expect(page.getByRole('button', { name: 'Reload', exact: true })).toBeHidden();

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  } finally {
    await page.request.delete(`/v1/dashboards/${created.id}`);
  }
});

test('a reload after a refused save takes the stored parameters, and the next save keeps them', async ({
  page,
}) => {
  const made = await page.request.post('/v1/dashboards', {
    data: { name: 'Weekly board', definition: { parameters: { range: '7d' }, cards: [] } },
  });
  const created = (await made.json()) as Dashboard;
  try {
    await page.goto(`/dashboards/${created.id}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const parameters = { range: '30d', groupBy: 'week' };
    const theirs = await page.request.patch(`/v1/dashboards/${created.id}`, {
      data: {
        name: 'Monthly board',
        definition: { parameters, cards: [] },
        version: created.version,
      },
    });
    expect(theirs.ok()).toBe(true);

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
      'Monthly board',
    );

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
    const stored = await page.request.get(`/v1/dashboards/${created.id}`);
    expect(((await stored.json()) as Dashboard).definition.parameters).toEqual(parameters);
  } finally {
    await page.request.delete(`/v1/dashboards/${created.id}`);
  }
});
