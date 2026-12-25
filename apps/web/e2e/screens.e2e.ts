// What the main screens look like, against a committed picture of each. They run on the demo build,
// whose fleet lives in the browser: with the browser's clock stopped, nothing on screen depends on
// when or where the run happens, apart from the renderer, which is why baselines are CI's own.
import { existsSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

const SCREENS = {
  monitoring: '/',
  unit: '/units/v1',
  events: '/events',
  video: '/video/library',
  reports: '/reports',
  dashboard: '/dashboards/d1',
  settings: '/settings/general',
  'sensor-template': '/settings/templates/sensors/eh26',
  'time-alert-editor': '/settings/time-alerts/weekly-note',
  'time-alert-history': '/settings/time-alerts?history=1',
};

// What only shows after a click: a picture of the screen as it opens says nothing about these.
const STATES: Record<string, { path: string; open?: (page: Page) => Promise<void> }> = {
  'sensor-template-group': {
    path: '/settings/templates/sensors/eh26',
    open: async (page) => {
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('button', { name: 'Apply to a unit group', exact: true }).click();
      await page
        .getByRole('dialog', { name: /to a unit group/ })
        .getByRole('button', { name: /^Group/ })
        .click();
      await page.getByRole('button', { name: 'Trucks', exact: true }).click();
    },
  },
  'unit-picker': {
    path: '/reports',
    open: (page) => page.getByRole('button', { name: /^Units/ }).click(),
  },
  'view-new': {
    path: '/units/v1',
    open: async (page) => {
      await page.getByTitle('Settings', { exact: true }).click();
      await page.getByRole('button', { name: 'New view', exact: true }).click();
    },
  },
  'view-deleted': {
    path: '/units/v1',
    open: async (page) => {
      await page.getByTitle('Settings', { exact: true }).click();
      await page.getByRole('button', { name: 'Deleted views', exact: true }).click();
    },
  },
  'time-alert-letter': {
    path: '/settings/time-alerts/weekly-note',
  },
  'time-alert-empty-recipients': {
    path: '/settings/time-alerts/new',
    open: (page) => page.getByRole('button', { name: 'Save', exact: true }).click(),
  },
};

const PICTURES = [
  ...Object.entries(SCREENS).map(([name, path]) => ({ name, path, open: undefined })),
  ...Object.entries(STATES).map(([name, state]) => ({ name, ...state })),
];

const WIDTHS = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
];

// A basemap with nothing on it: tiles change under us, and the console's own layers still draw.
const BASEMAP = {
  version: 8,
  sources: {},
  layers: [{ id: 'land', type: 'background', paint: { 'background-color': '#8a8f98' } }],
};

const NOW = new Date('2026-03-18T12:00:00Z');

for (const theme of ['light', 'dark']) {
  for (const viewport of WIDTHS) {
    test.describe(`${theme} at ${viewport.width}px`, () => {
      test.use({ viewport });

      for (const { name, path, open } of PICTURES) {
        test(name, async ({ page, baseURL }, testInfo) => {
          // Clip posters are files the demo does not carry.
          await page.route('**/v1/**/file*', (route) => route.abort());
          await page.route(
            (url) => url.origin !== baseURL,
            (route) =>
              route.request().url().endsWith('/style.json')
                ? route.fulfill({ json: BASEMAP })
                : route.abort(),
          );
          await page.addInitScript((chosen) => {
            localStorage.setItem('routly-appearance', JSON.stringify({ theme: chosen }));
          }, theme);
          // Paused, then run by hand: the demo raises an alarm every twelve seconds of its own
          // time, and a toast would land in the picture of any run slow enough to reach one.
          await page.clock.install({ time: NOW });
          await page.clock.pauseAt(new Date(NOW.getTime() + 1_000));
          // In steps: a screen's chunk, its data and its map each arrive between two timers.
          const settle = async (steps: number) => {
            await page.waitForLoadState('networkidle');
            for (let step = 0; step < steps; step++) {
              await page.clock.runFor(500);
              await page.waitForLoadState('networkidle');
            }
          };
          await page.goto(path);
          await settle(10);
          if (open) {
            await open(page);
            await settle(2);
          }
          await expect(page.getByText('Loading map')).toHaveCount(0);
          if (name === 'time-alert-editor' && viewport.width === 375) {
            // A setting's qualifier must wrap, not continue off the narrow viewport.
            const heading = page.getByRole('heading', {
              name: 'Active console recipients with email addresses',
              exact: true,
            });
            const text = await heading.evaluate((node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              const bounds = range.getBoundingClientRect();
              return { left: bounds.left, right: bounds.right, width: window.innerWidth };
            });
            expect(text.left).toBeGreaterThanOrEqual(0);
            expect(text.right).toBeLessThanOrEqual(text.width);
          }
          await page.evaluate(() => document.fonts.ready);
          if (name === 'time-alert-letter') {
            await page
              .getByText(
                'Recipients and their email addresses are fixed when a boundary is saved. Changes take effect on later boundaries.',
                { exact: true },
              )
              .scrollIntoViewIfNeeded();
            for (const text of [
              'The exact subject and body are sent as written. There are no unit fields, measurements or substitutions.',
              'Recipients and their email addresses are fixed when a boundary is saved. Changes take effect on later boundaries.',
            ]) {
              await expect(page.getByText(text, { exact: true })).toBeInViewport();
            }
          }
          const shot = `${name}-${theme}-${viewport.width}`;
          // Where no baseline may be written, Playwright takes no picture of a screen that has
          // none, and the picture is what the next baseline is made from.
          if (!existsSync(testInfo.snapshotPath(`${shot}.png`, { kind: 'screenshot' }))) {
            await page.screenshot({
              path: testInfo.outputPath(`${shot}-actual.png`),
              animations: 'disabled',
              scale: 'css',
            });
          }
          await expect(page).toHaveScreenshot(`${shot}.png`);
        });
      }
    });
  }
}
