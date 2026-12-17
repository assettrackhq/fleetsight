// A unit's sensors from the owner's side: made from a preset in Settings, read on General's data
// card, moved to the top and deleted.
import type { SensorDef, SensorDefs, SensorPreview, Units } from '@fleetsight/contract';
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

// The demo fleet sends no analogue input; its signal level (item 0x30) is a number it does send.
const PARAMETER = 'jt808.0x30';
const NAME = 'Cab temperature';

test('a sensor is added from a preset, read on General, moved to the top and deleted', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles.at(-1);
  expect(unit, 'the demo fleet has units').toBeDefined();
  const config = `/v1/vehicles/${unit?.id}/sensors/config`;
  const before = await read<SensorDefs>(page, config);
  expect(before.parameters).toContain(PARAMETER);
  const top = before.sensors.find((s) => s.type !== 'system');
  expect(top, 'the demo unit has a sensor to move above').toBeDefined();

  await page.goto(`/units/${unit?.id}?tab=settings`);
  await page.getByRole('button', { name: 'Add sensor' }).click();
  await page.getByRole('button', { name: 'Temperature', exact: true }).click();

  // A pane is named by its title, and the sensor's title is its name field.
  const draft = page.getByRole('region', { name: 'Temperature' });
  await draft.getByRole('textbox', { name: 'Name' }).fill(NAME);
  const panel = page.getByRole('region', { name: NAME });
  const formula = panel.getByRole('textbox', { name: 'Formula' });
  await formula.pressSequentially('jt808.0x3');
  await page.getByRole('option', { name: PARAMETER, exact: true }).click();
  await expect(formula).toHaveValue(PARAMETER);
  const previewed = page.waitForResponse(
    (r) =>
      r.url().endsWith(`${config}/preview`) &&
      r.request().postDataJSON()?.formula === `${PARAMETER} / 10`,
  );
  await formula.press('End');
  await formula.pressSequentially(' / 10');
  const { points } = (await (await previewed).json()) as SensorPreview;
  expect(points.length).toBeGreaterThan(0);
  await expect(panel.getByText('Preview', { exact: true })).toBeVisible();
  await expect(panel.getByText(points.at(-1)?.text ?? '', { exact: true }).first()).toBeVisible();

  const readsAs = panel.getByRole('group', { name: 'Reads as' });
  await readsAs.getByRole('button', { name: 'Add', exact: true }).click();
  await readsAs.getByRole('textbox', { name: 'To' }).fill('0');
  await readsAs.getByRole('textbox', { name: 'Word' }).fill('Frozen');
  await readsAs.getByRole('button', { name: 'No colour' }).click();
  await page.getByRole('button', { name: 'Blue', exact: true }).click();

  const made = page.waitForResponse(
    (r) => r.url().endsWith(config) && r.request().method() === 'POST',
  );
  // The footer's Add is the panel's last; the tables above it have an Add of their own.
  await panel.getByRole('button', { name: 'Add', exact: true }).last().click();
  const sensor = (await (await made).json()) as SensorDef;
  expect(sensor).toMatchObject({
    name: NAME,
    formula: `${PARAMETER} / 10`,
    intervals: [{ from: null, to: 0, word: 'Frozen', tone: 'blue' }],
  });
  await expect(page.getByRole('status')).toHaveText('Sensor added.');
  await panel.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'General', exact: true }).click();
  const reading = page.getByRole('term').filter({ hasText: NAME }).locator('..');
  await expect(reading.getByRole('definition').locator('svg')).toBeVisible();

  await page
    .getByRole('button')
    .filter({ hasText: /^Settings$/ })
    .click();
  const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  const ordered = page.waitForResponse((r) => r.url().endsWith(`${config}/order`));
  await row(NAME).dragTo(row(top?.name ?? ''));
  const { sensors } = (await (await ordered).json()) as SensorDefs;
  expect(sensors[0]?.id).toBe(sensor.id);
  await expect
    .poll(async () => (await read<SensorDefs>(page, config)).sensors[0]?.id)
    .toBe(sensor.id);

  await row(NAME).getByRole('button').click();
  await panel.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete it' }).click();
  await expect(page.getByRole('status')).toHaveText('Sensor deleted.');
  await expect(row(NAME)).toHaveCount(0);
  await expect
    .poll(async () =>
      (await read<SensorDefs>(page, config)).sensors.some((s) => s.id === sensor.id),
    )
    .toBe(false);
});
