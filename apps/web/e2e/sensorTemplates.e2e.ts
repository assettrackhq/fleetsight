// A sensor template from the owner's side: made from one unit's own sensors in Settings, applied to a
// second unit, one of its sensors detached there, the template left, and deleted once no unit follows.

import { expect, type Page, test } from '@playwright/test';
import type { SensorDefs, SensorTemplate, SensorTemplates, Units } from '@routly/contract';
import { read } from './read.ts';

const PARAMETER = 'jt808.0x30';
// Names of their own, so the sensors spec and a rerun on the same stand never meet these rows.
const STAMP = Date.now().toString(36);
const TEMPLATE = `Probe kit ${STAMP}`;
const KEPT = `Probe left ${STAMP}`;
const DETACHED = `Probe right ${STAMP}`;
const ENTERED = `Probe enter ${STAMP}`;
const ADDED = `Probe add ${STAMP}`;
const LEFT_EDITOR = `Probe leave ${STAMP}`;

// The confirm's dialog carries no name of its own; its heading says which it is.
const dialog = (page: Page, title: string) =>
  page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: title }) });

const followed = (page: Page, unit: string) =>
  page.waitForResponse((r) => r.url().endsWith(`/v1/vehicles/${unit}/sensors/template`));

const config = (unit: string) => `/v1/vehicles/${unit}/sensors/config`;

async function addSensor(page: Page, unit: string, name: string) {
  const made = await page.request.post(config(unit), {
    data: { name, type: 'custom', formula: PARAMETER },
  });
  expect(made.status(), `${name} is added to ${unit}`).toBe(201);
}

test('a template is made from a unit, applied to another, detached from, left and deleted', async ({
  page,
}) => {
  // The longest journey in the suite: Settings and the unit twice over, each settling before a click.
  test.slow();
  // The sensors spec works on the last unit; this one keeps to the first two.
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const [a, b] = vehicles;
  if (!a || !b) throw new Error('the demo fleet has two units');
  expect((await read<SensorDefs>(page, config(a.id))).parameters).toContain(PARAMETER);
  await addSensor(page, a.id, KEPT);
  await addSensor(page, a.id, DETACHED);
  // An own sensor of the same name, which applying the template takes the place of.
  await addSensor(page, b.id, KEPT);

  await page.goto('/settings/templates/sensors');
  await page.getByRole('button', { name: 'New template', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/templates\/sensors\/new$/);
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  await expect(page.getByText('Name the template first')).toBeVisible();
  await name.fill(TEMPLATE);
  const made = page.waitForResponse(
    (r) => r.url().endsWith('/v1/sensor-templates') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /^From unit/ }).click();
  await page.locator('dialog').getByRole('button', { name: a.name, exact: true }).click();
  const template = (await (await made).json()) as SensorTemplate;
  expect(template.name).toBe(TEMPLATE);
  expect(template.entries.map((e) => e.name)).toEqual(expect.arrayContaining([KEPT, DETACHED]));
  await expect(page).toHaveURL(new RegExp(`/settings/templates/sensors/${template.id}$`));
  const opened = page.getByRole('region', { name: TEMPLATE });
  await expect(opened.getByRole('button', { name: new RegExp(KEPT) })).toBeVisible();
  await expect(opened.getByRole('button', { name: new RegExp(DETACHED) })).toBeVisible();

  // A template's entry opens one level deeper in the same pane, with its own way back.
  await opened.getByRole('button', { name: new RegExp(KEPT) }).click();
  const entryPane = page.getByRole('region', { name: KEPT });
  await expect(entryPane.getByRole('textbox', { name: 'Formula' })).toBeVisible();
  await entryPane.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(opened.getByRole('button', { name: new RegExp(KEPT) })).toBeVisible();

  // A reload opens the same item, and Back returns to the list.
  await page.reload();
  await expect(page.getByRole('region', { name: TEMPLATE })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/templates\/sensors$/);

  await page.goto(`/units/${b.id}?tab=settings`);
  const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  const templateRow = page.getByRole('button', { name: /^Template/ });
  await expect(templateRow).toContainText('None');
  await templateRow.click();
  await page.getByRole('button', { name: TEMPLATE, exact: true }).click();
  const asked = dialog(page, `Apply ${TEMPLATE}?`);
  await expect(asked).toContainText(KEPT);
  const applied = followed(page, b.id);
  await asked.getByRole('button', { name: 'Apply', exact: true }).click();
  const following = (await (await applied).json()) as SensorDefs;
  expect(following.template).toEqual({ id: template.id, name: TEMPLATE });
  for (const name of [KEPT, DETACHED]) {
    const ofName = following.sensors.filter((s) => s.name === name);
    expect(ofName, `${name} is the template's alone`).toHaveLength(1);
    expect(ofName[0]?.template?.id).toBe(template.id);
  }
  await expect(page.getByRole('status')).toHaveText('Template applied.');
  await expect(templateRow).toContainText(TEMPLATE);
  await expect(row(KEPT)).toHaveCount(1);
  await expect(row(KEPT)).toContainText(TEMPLATE);
  await expect(row(DETACHED)).toContainText(TEMPLATE);

  // A template's sensor reads; Detach makes it the unit's own, and the panel moves to the copy.
  await row(DETACHED).getByRole('button').click();
  const panel = page.getByRole('region', { name: DETACHED });
  await expect(panel.getByRole('textbox', { name: 'Formula' })).not.toBeEditable();
  const detached = page.waitForResponse((r) => r.url().endsWith('/detach'));
  await panel.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Detach', exact: true }).click();
  const after = (await (await detached).json()) as SensorDefs;
  expect(after.template?.id).toBe(template.id);
  expect(after.sensors.find((s) => s.name === DETACHED)?.template).toBeNull();
  expect(after.sensors.find((s) => s.name === KEPT)?.template?.id).toBe(template.id);
  await expect(page.getByRole('status')).toHaveText('Sensor detached.');
  await expect(panel.getByRole('textbox', { name: 'Formula' })).toBeEditable();
  await expect(row(DETACHED)).not.toContainText(TEMPLATE);

  // A template a unit follows is not deleted; the way there is the template sensor's own menu.
  await row(KEPT).getByRole('button').click();
  await page.getByRole('region', { name: KEPT }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Open template' }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/templates/sensors/${template.id}$`));
  await deleteTemplate(page, 400);
  await expect(page.getByText(`${TEMPLATE}: units follow this template`)).toBeVisible();
  await expect(page.getByRole('region', { name: TEMPLATE })).toBeVisible();

  // Leaving keeps every sensor the template gave, now the unit's own.
  await page.goto(`/units/${b.id}?tab=settings`);
  await templateRow.click();
  await page.getByRole('button', { name: 'None', exact: true }).click();
  const leave = dialog(page, `Leave ${TEMPLATE}?`);
  const left = followed(page, b.id);
  await leave.getByRole('button', { name: 'Leave', exact: true }).click();
  const own = (await (await left).json()) as SensorDefs;
  expect(own.template).toBeNull();
  for (const name of [KEPT, DETACHED]) {
    expect(own.sensors.filter((s) => s.name === name && !s.template)).toHaveLength(1);
  }
  await expect(page.getByRole('status')).toHaveText('Template left.');
  await expect(templateRow).toContainText('None');
  await expect(row(KEPT)).not.toContainText(TEMPLATE);
  await expect(row(DETACHED)).toHaveCount(1);

  await page.goto(`/settings/templates/sensors/${template.id}`);
  await deleteTemplate(page, 200);
  await expect(page).toHaveURL(/\/settings\/templates\/sensors$/);
  await expect(page.getByRole('region', { name: TEMPLATE })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: TEMPLATE })).toHaveCount(0);
  const { templates } = await read<SensorTemplates>(page, '/v1/sensor-templates');
  expect(templates.some((t) => t.id === template.id)).toBe(false);
});

test('a template is made by its name or Add sensor, and leaving its editor makes nothing', async ({
  page,
}) => {
  const made: string[] = [];
  const post = () =>
    page.waitForResponse(
      (r) => r.url().endsWith('/v1/sensor-templates') && r.request().method() === 'POST',
    );
  try {
    await page.goto('/settings/templates/sensors');
    await page.getByRole('button', { name: 'New template', exact: true }).click();
    const leaving = page.getByRole('textbox', { name: 'Name' });
    await expect(leaving).toBeFocused();
    await leaving.fill(LEFT_EDITOR);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/templates\/sensors$/);
    const { templates } = await read<SensorTemplates>(page, '/v1/sensor-templates');
    expect(templates.some((t) => t.name === LEFT_EDITOR)).toBe(false);

    // Enter keeps the name and makes the template; the field keeps focus.
    await page.getByRole('button', { name: 'New template', exact: true }).click();
    const named = page.getByRole('textbox', { name: 'Name' });
    await named.fill(ENTERED);
    const entered = post();
    await named.press('Enter');
    const byName = (await (await entered).json()) as SensorTemplate;
    made.push(byName.id);
    expect(byName.name).toBe(ENTERED);
    await expect(page).toHaveURL(new RegExp(`/settings/templates/sensors/${byName.id}$`));
    const opened = page.getByRole('region', { name: ENTERED });
    await expect(opened.getByRole('button', { name: /^Name/ })).toBeFocused();
    await opened.getByRole('button', { name: 'Add sensor' }).click();
    await expect(page.getByRole('button', { name: 'Temperature', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // Add sensor after a typed name makes the template and opens its menu.
    await page.goto('/settings/templates/sensors');
    await page.getByRole('button', { name: 'New template', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill(ADDED);
    const added = post();
    await page.getByRole('button', { name: 'Add sensor' }).click();
    const byAdd = (await (await added).json()) as SensorTemplate;
    made.push(byAdd.id);
    expect(byAdd.name).toBe(ADDED);
    await expect(page).toHaveURL(new RegExp(`/settings/templates/sensors/${byAdd.id}$`));
    await expect(page.getByRole('button', { name: 'Temperature', exact: true })).toBeVisible();
  } finally {
    for (const id of made) await page.request.delete(`/v1/sensor-templates/${id}`);
  }
});

test('the template list counts the units of a group it was just applied to', async ({ page }) => {
  const tag = STAMP.toUpperCase().padStart(9, '0');
  const post = async <T>(path: string, data: object) => {
    const made = await page.request.post(path, { data });
    expect(made.ok(), await made.text()).toBe(true);
    return (await made.json()) as T & { id: string };
  };
  const template = await post<SensorTemplate>('/v1/sensor-templates', { name: `Counted ${STAMP}` });
  const unit = await post('/v1/vehicles', {
    name: `Template count ${tag}`,
    ident: `${tag}8`,
    protocol: 'n9m',
    cameraChannels: 1,
  });
  const group = await post('/v1/unit-groups', { name: `Counted ${tag}`, unitIds: [unit.id] });
  try {
    await page.goto('/settings/templates/sensors');
    const row = page.getByRole('row', { name: new RegExp(template.name) });
    await expect(row.getByText('0', { exact: true })).toBeVisible();
    await row.click();

    // Nothing picked is no group, not all of them; a list that failed to load is not an empty one.
    await page.route('**/v1/unit-groups', (route) => route.abort());
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Apply to a unit group', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /to a unit group/ });
    const field = dialog.getByRole('button', { name: /^Group/ });
    await expect(field).toHaveText('GroupNone');
    await field.click();
    await expect(page.getByText('Unit groups could not be loaded.')).toBeVisible();
    await expect(page.getByText('No groups match')).toHaveCount(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('button', { name: `Counted ${tag}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Apply to group', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goBack();
    await expect(row.getByText('1', { exact: true })).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.delete(`/v1/unit-groups/${group.id}`);
    await page.request.delete(`/v1/vehicles/${unit.id}`);
    await page.request.delete(`/v1/sensor-templates/${template.id}`);
  }
});

/** Deletes the template open in Settings through its menu and confirm, expecting `status`. */
async function deleteTemplate(page: Page, status: number) {
  const panel = page.getByRole('region', { name: TEMPLATE });
  await panel.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const answered = page.waitForResponse(
    (r) => r.url().includes('/v1/sensor-templates/') && r.request().method() === 'DELETE',
  );
  await page.getByRole('button', { name: 'Delete it' }).click();
  expect((await answered).status()).toBe(status);
}
