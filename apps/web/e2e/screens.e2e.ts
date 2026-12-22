// What the main screens look like, against a committed picture of each. They run on the demo build,
// whose fleet lives in the browser: with the browser's clock stopped, nothing on screen depends on
// when or where the run happens, apart from the renderer, which is why baselines are CI's own.
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const SCREENS = {
  monitoring: '/',
  unit: '/units/v1',
  events: '/events',
  video: '/video/library',
  reports: '/reports',
  dashboard: '/dashboards/d1',
  settings: '/settings/general',
};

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

      for (const [name, path] of Object.entries(SCREENS)) {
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
          await page.goto(path);
          await page.waitForLoadState('networkidle');
          // In steps: a screen's chunk, its data and its map each arrive between two timers.
          for (let step = 0; step < 10; step++) {
            await page.clock.runFor(500);
            await page.waitForLoadState('networkidle');
          }
          await expect(page.getByText('Loading map')).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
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
