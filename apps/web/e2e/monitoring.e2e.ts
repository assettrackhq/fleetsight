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

test('the map credits its basemap and GeoNames, also after a change of style', async ({ page }) => {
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
            attribution: `<a href="https://www.openstreetmap.org/copyright">${roads ? 'Roads' : 'Plain'}</a>`,
          },
        },
        layers: [{ id: 'base', type: 'fill', source: 'base' }],
      },
    });
  });
  await page.goto('/');
  // The list floats over the map's corner that holds the credits.
  await page.getByRole('button', { name: 'Fold', exact: true }).click();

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
  };
  await shown('Plain');

  await page.getByRole('button', { name: 'Map view' }).click();
  await page.getByText('Roads', { exact: true }).click();
  await shown('Roads');

  const info = credits.locator('summary');
  await info.click();
  await expect(credits.getByRole('link').first()).toBeHidden();
  await info.click();
  await shown('Roads');
});
