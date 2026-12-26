// The unit list's lines in a real browser: what fits at each width, where every target leads, and
// the editor of their badges. Readings are answered here, so the other tests' rows stay as they were.
import { expect, type Page, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { line } from './line.ts';
import { read } from './read.ts';

const NAMES = ['Battery', 'Cargo', 'Fuel', 'Door', 'Signal'];
const EVENTS = 'open_tasks';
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
      if (localStorage.getItem('fs.list.badges') === null)
        localStorage.setItem('fs.list.badges', String(list));
      if (width) localStorage.setItem('monitoring.dock', String(width));
    },
    [JSON.stringify(keys), dock ?? 0] as const,
  );

/** Every unit with this many open tasks. */
const withTasks = (page: Page, count: number) =>
  page.route('**/v1/vehicles', async (route) => {
    const answer = await route.fetch();
    const json = (await answer.json()) as Units;
    for (const unit of json.vehicles) unit.openEvents = count;
    await route.fulfill({ response: answer, json });
  });

for (const [width, badges] of [
  [280, 2],
  [339, 2],
  [340, 3],
  [400, 3],
  [520, 3],
  [640, 3],
] as const)
  test(`a list ${width}px wide has room for ${badges} and the location`, async ({ page }) => {
    await page.setViewportSize({ width: 1520, height: 800 });
    const { vehicles, asked } = await readings(page);
    await withTasks(page, 12);
    await choose(page, [EVENTS, ...KEYS.slice(0, 2)]);
    await page.goto('/');
    const row = line(page, vehicles[0]!.name);
    // The pane's own drag limits depend on the screen; the rule is the list's width alone.
    await page.addStyleTag({
      content: `section:has(ul){width:${width}px!important;max-width:none!important}`,
    });
    await expect(row.locator('[data-badge]:visible')).toHaveCount(badges);
    expect((await row.boundingBox())!.height).toBe(59);
    const place = row.locator('[id]').first();
    expect((await place.boundingBox())!.width).toBeGreaterThan(60);
    // The name, and a button or a link for each badge: no action of its own.
    await expect(row.locator('button:visible, a:visible')).toHaveCount(badges + 1);
    // One question for the whole list, however many units are on it.
    expect(asked).toHaveLength(1);
  });

test('a list starts with Events alone, asks for no readings, and shows none at zero', async ({
  page,
}) => {
  const { vehicles, asked } = await readings(page);
  await withTasks(page, 4);
  await page.goto('/');
  const badges = line(page, vehicles[0]!.name).locator('[data-badge]');
  await expect(badges).toHaveText(['4']);
  await page.unroute('**/v1/vehicles');
  await withTasks(page, 0);
  await page.reload();
  await expect(line(page, vehicles[0]!.name)).toBeVisible();
  await expect(badges).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('each target opens its own place, and the rest of the line opens the unit', async ({
  page,
}) => {
  const { vehicles } = await readings(page);
  const [first, second] = vehicles;
  await choose(page, [EVENTS, ...KEYS.slice(0, 2)]);
  // Already on every chart: a sensor pressed here joins them.
  await page.addInitScript(() => localStorage.setItem('fs.event.chart', 'speed:0'));
  await withTasks(page, 2);
  await page.goto('/');
  await line(page, second!.name).getByRole('button', { name: 'Battery: 12.6 V' }).click();
  await expect(page).toHaveURL(new RegExp(`unit=${second!.id}`));
  await expect(page).toHaveURL(/module=sensors/);
  await expect(page).toHaveURL(/sensor=speed(,|%2C)own-1-0/);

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

test('badges are picked over the list: three at most, Events among them, in an order the keyboard changes', async ({
  page,
}) => {
  const { vehicles } = await readings(page);
  await withTasks(page, 2);
  await choose(page, [EVENTS], 400);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Badges in the list' }).click();
  const editor = page.getByRole('region', { name: 'Badges in the list' });
  const add = editor.getByRole('button', { name: 'Add a badge' });
  await expect(editor.getByRole('status')).toHaveText('1 of 3');

  await add.click();
  await page
    .getByRole('searchbox', { name: 'Search sensors' })
    .or(page.getByRole('textbox', { name: 'Search sensors' }))
    .fill('car');
  await page.getByRole('checkbox', { name: 'Cargo' }).check();
  const badges = line(page, vehicles[0]!.name).locator('[data-badge]');
  await expect(badges).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();

  await editor.getByRole('button', { name: 'Cargo, 2 of 2' }).press('Alt+ArrowUp');
  await expect(editor.getByRole('button', { name: 'Cargo, 1 of 2' })).toBeFocused();
  await expect(badges.first()).toHaveAttribute('title', /^Cargo/);

  await add.click();
  await page.getByRole('checkbox', { name: 'Fuel' }).check();
  await expect(page.getByRole('checkbox', { name: 'Door' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('status')).toHaveText('3 of 3');
  await expect(add).toBeDisabled();
  await expect(editor.getByText('3 at most')).toBeVisible();

  await editor.getByRole('button', { name: 'Remove Events' }).click();
  await expect(add).toBeFocused();
  await expect(badges).toHaveCount(2);
  await expect(line(page, vehicles[0]!.name).getByRole('link')).toHaveCount(0);
  await add.click();
  await page.getByRole('checkbox', { name: 'Events' }).check();
  await page.keyboard.press('Escape');
  await expect(badges.last()).toHaveAttribute('title', '2 open tasks');

  // A unit opened meanwhile takes the list's place, and Escape closes the unit, not the editor.
  const name = vehicles[0]!.name;
  await line(page, name).getByRole('button', { name, exact: true }).click();
  await expect(page).toHaveURL(/unit=/);
  await expect(editor).toBeHidden();
  await expect(async () => {
    // The unit may have a trip open, which goes first; the list is back once the editor shows.
    if (!(await editor.isVisible())) await page.keyboard.press('Escape');
    await expect(editor).toBeVisible({ timeout: 2_000 });
  }).toPass();

  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(badges).toHaveCount(3);
  await expect(badges.first()).toHaveAttribute('title', /^Cargo/);
  // Add is off on a full list, so the editor opens with the focus on its first badge.
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Badges in the list' }).click();
  await expect(editor.getByRole('button', { name: 'Cargo, 1 of 3' })).toBeFocused();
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

test('Back brings the charts back to the sensors its address names', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const picks = () => page.evaluate(() => localStorage.getItem('fs.event.chart'));
  await page.goto(`/?unit=${vehicles[0]!.id}&module=sensors&sensor=speed`);
  await page
    .getByRole('button', { name: /^Ignition/ })
    .first()
    .click();
  await expect.poll(picks).toMatch(/ignition/);
  await page.goBack();
  await expect(page).toHaveURL(/sensor=speed$/);
  await expect.poll(picks).toMatch(/^speed:\d$/);
});

test('the picker says why there is nothing to choose from', async ({ page }) => {
  await page.route(/\/v1\/sensors(\?|$)/, (route) =>
    route.fulfill({ status: 500, json: { error: 'the readings are not there' } }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Badges in the list' }).click();
  await page.getByRole('button', { name: 'Add a badge' }).click();
  const picker = page.getByRole('dialog');
  await expect(picker.getByText('the readings are not there')).toBeVisible();
  await expect(picker.getByText('Nothing matches')).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('three badges fit, every target is a finger wide and none overlap', async ({ page }) => {
    const { vehicles } = await readings(page);
    await withTasks(page, 2);
    await choose(page, [EVENTS, ...KEYS]);
    await page.goto('/');
    const row = line(page, vehicles[0]!.name);
    await expect(row.locator('[data-badge]:visible')).toHaveCount(3);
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
    expect(boxes).toHaveLength(3);
    for (const [i, box] of boxes.entries()) {
      expect(box.right - box.left, `${box.name} is wide enough`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${box.name} is tall enough`).toBeGreaterThanOrEqual(44);
      if (i) expect(box.left).toBeGreaterThanOrEqual(boxes[i - 1]!.right - 0.01);
    }
  });
});
