import { expect, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { read } from './read.ts';

test('monitoring lists the fleet and opens a unit', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  expect(vehicles.length).toBeGreaterThan(0);

  await page.goto('/');
  for (const unit of vehicles) await expect(page.getByText(unit.name).first()).toBeVisible();

  const [first] = vehicles;
  await page.getByText(first.name).first().click();
  await page
    .getByRole('navigation', { name: 'Path' })
    .getByRole('link', { name: first.name })
    .click();
  await expect(page).toHaveURL(`/units/${first.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(first.name);
  await expect(page.getByText('Trips and stops')).toBeVisible();
});

test('the map keeps its credits folded behind their button, also after a change of style', async ({
  page,
}) => {
  // Each style credits its own source, so the second check cannot pass on the first style's credits.
  await page.route('**/style.json', (route) => {
    const roads = route.request().url().includes('voyager');
    return route.fulfill({
      json: {
        version: 8,
        sources: {
          base: {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
            attribution: `© <a href="https://www.openstreetmap.org/copyright">${roads ? 'Roads' : 'Plain'}</a> contributors, © <a href="https://carto.com">CARTO</a>`,
          },
        },
        layers: [{ id: 'base', type: 'fill', source: 'base' }],
      },
    });
  });
  await page.goto('/');

  const credits = page.locator('.maplibregl-ctrl-attrib');
  const shown = async (basemap: string) => {
    for (const [name, href] of [
      [basemap, 'https://www.openstreetmap.org/copyright'],
      ['Place names by GeoNames', 'https://www.geonames.org'],
      ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'],
    ]) {
      const link = credits.getByRole('link', { name, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', href);
    }
    await expect(credits.locator('p')).toHaveText([
      `© ${basemap} contributors`,
      '© CARTO',
      'Place names by GeoNames, CC BY 4.0',
    ]);
  };
  // Folded only counts once the style's own credit has arrived.
  const folded = async (basemap: string) => {
    await expect(credits).toContainText(basemap);
    await expect(credits.locator('summary')).toBeVisible();
    for (const link of await credits.locator('a').all()) await expect(link).toBeHidden();
  };
  await folded('Plain');

  await page.getByRole('button', { name: 'Map view' }).click();
  await page.getByText('Roads', { exact: true }).click();
  // The menu stays open over the corner the button is in.
  await page.keyboard.press('Escape');
  await folded('Roads');

  const info = credits.locator('summary');
  await info.click();
  await shown('Roads');
  await info.click();
  await folded('Roads');
  await info.press('Enter');
  await shown('Roads');
});

test("the credits' button stays beside the scale whatever the list of units does", async ({
  page,
}) => {
  await page.route('**/style.json', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.goto('/');
  const info = page.locator('.maplibregl-ctrl-attrib summary');
  const scale = page.locator('.maplibregl-ctrl-scale');
  // The first framing of the fleet moves the map, and the scale changes width with it.
  const places = () =>
    page.evaluate(() =>
      ['.maplibregl-ctrl-attrib summary', '.maplibregl-ctrl-scale'].map((one) => {
        const box = document.querySelector(one)?.getBoundingClientRect();
        return box ? [box.left, box.top, box.right, box.bottom].map(Math.round) : [];
      }),
    );
  const settled = async () => {
    await expect(info).toBeVisible();
    await expect(scale).toBeVisible();
    let last = '';
    await expect
      .poll(
        async () => {
          const now = JSON.stringify(await places());
          const same = now === last;
          last = now;
          return same;
        },
        { intervals: [500] },
      )
      .toBe(true);
    return places();
  };

  await expect(page.locator('.maplibregl-marker').first()).toBeAttached();
  const narrow = await settled();
  const [button = [], bar = []] = narrow;
  expect((bar[0] ?? 0) - (button[2] ?? 0)).toBe(4);
  expect([button[1], button[3]]).toEqual([bar[1], bar[3]]);

  const list = page.getByRole('region', { name: 'Units' });
  const before = (await list.boundingBox())?.width ?? 0;
  const edge = page.getByRole('separator', { name: 'Resize the pane' });
  for (let press = 0; press < 8; press++) await edge.press('ArrowRight');
  await expect
    .poll(async () => (await list.boundingBox())?.width ?? 0)
    .toBeGreaterThan(before + 100);
  expect(await settled()).toEqual(narrow);

  await page.getByRole('button', { name: 'Fold', exact: true }).first().click();
  await expect.poll(async () => (await list.boundingBox())?.width ?? 0).toBeLessThan(100);
  expect(await settled()).toEqual(narrow);
});
