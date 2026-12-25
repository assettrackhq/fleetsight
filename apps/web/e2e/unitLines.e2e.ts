// The unit list's lines in a real browser: what fits at each width, where every target leads, and
// the editor of their sensors. Readings are answered here, so the other tests' rows stay as they were.
import { expect, type Page, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { line } from './line.ts';
import { read } from './read.ts';

const NAMES = ['Battery', 'Cargo', 'Fuel', 'Door', 'Signal'];
const KEYS = NAMES.map((name) => `sensor:${name.toLowerCase()}`);

/** Answers the fleet's readings, each unit's sensors under ids of its own; returns what was asked. */
async function readings(page: Page) {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const asked: string[] = [];
  await page.route(/\/v1\/sensors(\?|$)/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({
      json: {
        units: vehicles.map((unit, n) => ({
          unitId: unit.id,
          sensors: NAMES.map((label, i) => ({
            key: `own-${n}-${i}`,
            label,
            value: '12.6 V',
            at: new Date().toISOString(),
            type: 'custom',
            unit: 'V',
            icon: 'battery',
            state: null,
            raw: 12.6,
            ...(label === 'Signal' ? { tone: 'red' } : {}),
          })),
        })),
        total: vehicles.length,
        page: 1,
        pageSize: 200,
      },
    });
  });
  return { vehicles, asked };
}

const choose = (page: Page, keys: string[], dock?: number) =>
  page.addInitScript(
    ([list, width]) => {
      if (localStorage.getItem('fs.list.sensors') === null)
        localStorage.setItem('fs.list.sensors', String(list));
      if (width) localStorage.setItem('monitoring.dock', String(width));
    },
    [JSON.stringify(keys), dock ?? 0] as const,
  );

for (const [width, sensors, speed] of [
  [300, 1, false],
  [339, 1, false],
  [340, 2, false],
  [400, 3, false],
  [460, 4, false],
  [500, 5, false],
  [600, 5, true],
] as const)
  test(`a list ${width}px wide has room for ${sensors}`, async ({ page }) => {
    await page.setViewportSize({ width: 1520, height: 800 });
    const { vehicles, asked } = await readings(page);
    await page.route('**/v1/vehicles', async (route) => {
      const answer = await route.fetch();
      const json = (await answer.json()) as Units;
      for (const unit of json.vehicles) unit.status = 'moving';
      await route.fulfill({ response: answer, json });
    });
    await choose(page, KEYS);
    await page.goto('/');
    const row = line(page, vehicles[0]!.name);
    // The pane's own drag limits depend on the screen; the rule is the list's width alone.
    await page.addStyleTag({
      content: `section:has(ul){width:${width}px!important;max-width:none!important}`,
    });
    await expect(row.locator('[data-line-sensor]:visible')).toHaveCount(sensors);
    const more = row.getByRole('button', { name: /more sensor/ });
    if (sensors < 5) await expect(more).toHaveText(new RegExp(`\\+${5 - sensors}`));
    else await expect(more).toHaveCount(0);
    await expect(row.getByText(/km\/h|mph/)).toBeVisible({ visible: speed });
    expect((await row.boundingBox())!.height).toBe(59);
    // One question for the whole list, however many units are on it.
    expect(asked).toHaveLength(1);
  });

test('with no sensor chosen the list asks for no readings', async ({ page }) => {
  const { vehicles, asked } = await readings(page);
  await page.goto('/');
  await expect(line(page, vehicles[0]!.name)).toBeVisible();
  await expect(page.locator('[data-line-sensor]')).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('each target opens its own place, and the rest of the line opens the unit', async ({
  page,
}) => {
  const { vehicles } = await readings(page);
  const [first, second] = vehicles;
  await choose(page, KEYS.slice(0, 3));
  // Already on every chart: a sensor pressed here joins them.
  await page.addInitScript(() => localStorage.setItem('fs.event.chart', 'speed:0'));
  await page.route('**/v1/vehicles', async (route) => {
    const answer = await route.fetch();
    const json = (await answer.json()) as Units;
    for (const unit of json.vehicles) unit.openEvents = 2;
    await route.fulfill({ response: answer, json });
  });
  await page.goto('/');
  await line(page, second!.name).getByRole('button', { name: 'Battery: 12.6V' }).click();
  await expect(page).toHaveURL(new RegExp(`unit=${second!.id}`));
  await expect(page).toHaveURL(/module=sensors/);
  await expect(page).toHaveURL(/sensor=speed(,|%2C)own-1-0/);

  await page.goto('/');
  await line(page, first!.name)
    .getByRole('button', { name: /more sensor/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: /Fuel/ }).click();
  await expect(page).toHaveURL(/sensor=speed(,|%2C)own-0-2/);

  await page.goto('/');
  // Under the name, on the location: no target of its own.
  await line(page, first!.name).click({ position: { x: 60, y: 45 } });
  await expect(page).toHaveURL(new RegExp(`unit=${first!.id}`));
  await expect(page).not.toHaveURL(/module=/);

  // A view kept in Tasks must not narrow what the count promised.
  await page.evaluate(() => localStorage.setItem('fs-view:events', 'type=sos&assignee=none'));
  await page.goto('/');
  await line(page, first!.name).getByRole('link', { name: '2 open tasks' }).click();
  await expect(page).toHaveURL(new RegExp(`/events\\?unit=${first!.id}$`));
});

test('lines are customized over the list: five at most, in an order the keyboard changes', async ({
  page,
}) => {
  const { vehicles } = await readings(page);
  await choose(page, KEYS.slice(0, 1), 400);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Customize lines' }).click();
  const editor = page.getByRole('region', { name: 'Customize lines' });
  await expect(editor.getByRole('status')).toHaveText('1 of 5');

  await editor.getByRole('button', { name: 'Add sensor' }).click();
  await page
    .getByRole('searchbox', { name: 'Search sensors' })
    .or(page.getByRole('textbox', { name: 'Search sensors' }))
    .fill('car');
  await page.getByRole('checkbox', { name: 'Cargo' }).check();
  const row = line(page, vehicles[0]!.name);
  await expect(row.locator('[data-line-sensor]')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('button', { name: 'Add sensor' })).toBeFocused();

  await editor.getByRole('button', { name: 'Cargo, 2 of 2' }).press('Alt+ArrowUp');
  await expect(editor.getByRole('button', { name: 'Cargo, 1 of 2' })).toBeFocused();
  await expect(row.locator('[data-line-sensor]').first()).toHaveAttribute('title', /^Cargo/);

  await editor.getByRole('button', { name: 'Add sensor' }).click();
  for (const name of ['Fuel', 'Door', 'Signal']) await page.getByRole('checkbox', { name }).check();
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('status')).toHaveText('5 of 5');
  await expect(editor.getByRole('button', { name: 'Add sensor' })).toBeDisabled();
  await expect(editor.getByText('5 is the most a line holds')).toBeVisible();

  // A unit opened meanwhile takes the list's place, and Escape closes the unit, not the editor.
  await row.getByRole('button', { name: vehicles[0]!.name, exact: true }).click();
  await expect(page).toHaveURL(/unit=/);
  await expect(editor).toBeHidden();
  await expect(async () => {
    // The unit may have a trip open, which goes first; the list is back once the editor shows.
    if (!(await editor.isVisible())) await page.keyboard.press('Escape');
    await expect(editor).toBeVisible({ timeout: 2_000 });
  }).toPass();

  await editor.getByRole('button', { name: 'Remove Cargo' }).click();
  await expect(editor.getByRole('button', { name: 'Add sensor' })).toBeFocused();
  await editor.getByRole('button', { name: 'Done' }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(line(page, vehicles[0]!.name).locator('[data-line-sensor]')).toHaveCount(4);
});

test("a unit's sensor still opens when other units' sensors fill the picks", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('fs.event.chart', 'speed:0,gone1:1,gone2:2,gone3:3,gone4:4'),
  );
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  await page.goto(`/?unit=${vehicles[0]!.id}&module=sensors`);
  await page
    .getByRole('button', { name: /^Ignition/ })
    .first()
    .click();
  await expect(page).toHaveURL(/sensor=gone1.*ignition/);
});

test('the picker says why there is nothing to choose from', async ({ page }) => {
  await page.route(/\/v1\/sensors(\?|$)/, (route) =>
    route.fulfill({ status: 500, json: { error: 'the readings are not there' } }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Customize lines' }).click();
  await page.getByRole('button', { name: 'Add sensor' }).click();
  const picker = page.getByRole('dialog');
  await expect(picker.getByText('the readings are not there')).toBeVisible();
  await expect(picker.getByText('Nothing matches')).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('two sensors fit, every target is a finger wide and none overlap', async ({ page }) => {
    const { vehicles } = await readings(page);
    await choose(page, KEYS);
    await page.goto('/');
    const row = line(page, vehicles[0]!.name);
    await expect(row.locator('[data-line-sensor]:visible')).toHaveCount(2);
    const boxes = await row.locator('button:visible, a:visible').evaluateAll((els) =>
      els.slice(1).map((el) => {
        const box = el.getBoundingClientRect();
        const after = getComputedStyle(el, '::after');
        const top = box.top + Number.parseFloat(after.top);
        return {
          name: el.getAttribute('aria-label') ?? el.textContent,
          left: box.left,
          right: box.right,
          height: box.bottom - Number.parseFloat(after.bottom) - top,
        };
      }),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(4);
    for (const [i, box] of boxes.entries()) {
      expect(box.right - box.left, `${box.name} is wide enough`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${box.name} is tall enough`).toBeGreaterThanOrEqual(44);
      if (i) expect(box.left).toBeGreaterThanOrEqual(boxes[i - 1]!.right - 0.01);
    }

    await row.getByRole('button', { name: /^Actions for/ }).tap();
    const sheet = page.getByRole('dialog');
    const entry = sheet.getByRole('button', { name: 'Commands' });
    expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await entry.tap();
    const box = (await sheet.boundingBox())!;
    expect(box.y + box.height).toBeCloseTo(844, 0);
    expect(box.width).toBeCloseTo(390, 0);
    await sheet.getByRole('button', { name: 'Back' }).tap();
    await expect(sheet.getByRole('button', { name: 'Unit groups' })).toBeVisible();
  });
});
