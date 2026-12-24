// A unit's trip detection in its Settings tab: a number set and kept across a reload, a comma
// decimal, a cleared row back at the install default, the detection switch and a refused value.

import { expect, type Page, test } from '@playwright/test';
import type { Units, UnitTrip } from '@routly/contract';
import { read } from './read.ts';

const MOVING = 'Minimum moving speed';
const CLEARED = {
  detection: null,
  movingKmh: null,
  stillSeconds: null,
  minMovingSeconds: null,
  shortestSeconds: null,
  leastKm: null,
  idleShortestSeconds: null,
  gapMinutes: null,
};

const tripOf = async (page: Page, unit: string) =>
  (await read<{ trip: UnitTrip }>(page, `/v1/vehicles/${unit}`)).trip;

test('a unit keeps its trip detection settings and the default returns when cleared', async ({
  page,
}) => {
  // Settings of the unit are its own rows; the sensors and templates specs touch sensors only.
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles.at(-1);
  if (!unit) throw new Error('the demo fleet has units');
  const url = `/units/${unit.id}?tab=settings`;
  const movingRow = page.getByRole('button', { name: new RegExp(`^${MOVING}`) });
  const detection = page.getByRole('button', { name: /^Movement detection/ });

  // Enter in the dialog saves and sends the edit; the receipt follows the answer.
  const dialog = page.getByRole('dialog', { name: MOVING, exact: true });
  const type = async (text: string) => {
    await movingRow.click();
    await dialog.getByRole('textbox', { name: MOVING, exact: true }).fill(text);
    await dialog.getByRole('textbox', { name: MOVING, exact: true }).press('Enter');
  };

  try {
    await page.goto(url);
    const before = await tripOf(page, unit.id);
    expect(before.own).not.toContain('movingKmh');
    expect(before.ignitionSensor, 'the demo unit has an Ignition sensor').toBe(true);
    await expect(movingRow).toContainText('3 km/h');

    await type('7');
    await expect(page.getByRole('status')).toHaveText('Saved.');
    await expect(movingRow).toContainText('7 km/h');
    await page.reload();
    await expect(movingRow).toContainText('7 km/h');
    const set = await tripOf(page, unit.id);
    expect(set.settings.movingKmh).toBe(7);
    expect(set.own).toContain('movingKmh');

    await type('7,5');
    await expect(movingRow).toContainText('7.5 km/h');
    expect((await tripOf(page, unit.id)).settings.movingKmh).toBe(7.5);

    // Out of range: nothing is sent, the dialog says why in words and the row keeps what was saved.
    for (const refused of ['0', '60']) {
      await type(refused);
      await expect(
        dialog.getByText('Minimum moving speed is a number from 1 km/h to 50 km/h.'),
      ).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
      await expect(movingRow).toContainText('7.5 km/h');
      expect((await tripOf(page, unit.id)).settings.movingKmh).toBe(7.5);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
    }

    await type('');
    await expect(movingRow).toContainText('3 km/h');
    const cleared = await tripOf(page, unit.id);
    expect(cleared.settings.movingKmh).toBe(3);
    expect(cleared.own).not.toContain('movingKmh');

    await expect(detection).toContainText('Ignition and speed');
    await detection.click();
    await page.getByRole('button', { name: 'Speed only', exact: true }).click();
    await expect(detection).toContainText('Speed only');
    expect((await tripOf(page, unit.id)).settings.detection).toBe('speed');
    await page.reload();
    await expect(detection).toContainText('Speed only');
    await detection.click();
    await page.getByRole('button', { name: 'Ignition and speed', exact: true }).click();
    await expect(detection).toContainText('Ignition and speed');
    expect((await tripOf(page, unit.id)).settings.detection).toBe('ignition');
  } finally {
    // A retry finds the unit on the install defaults, not with this run's overrides.
    await page.request.patch(`/v1/vehicles/${unit.id}`, { data: { trip: CLEARED } });
  }
});
