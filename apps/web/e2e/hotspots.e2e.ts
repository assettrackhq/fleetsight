import { expect, test } from '@playwright/test';
import type { EventHotspots } from '@routly/contract';
import { EVENT_TYPES } from '@routly/contract/plain';
import { read } from './read.ts';

test('a failed question shows its failure, not the answer before it', async ({ page }) => {
  // A phone, where the pane is the shortest.
  await page.setViewportSize({ width: 375, height: 800 });
  // No calendar has the first day, so the span falls back to the last 30 days.
  const first = page.waitForRequest(/\/v1\/events\/hotspots\?/);
  await page.goto('/?hotspots=2026-99-01..2026-12-10');
  const everyType = (await first).url();
  const pane = page.getByRole('region', { name: 'Event hotspots' });
  await expect(pane.getByRole('listitem').first()).toBeVisible();

  // The demo draws each day's events from its date, so the type to pick is one it has in this span.
  let picked = -1;
  for (const [i, type] of EVENT_TYPES.entries()) {
    const { hotspots } = await read<EventHotspots>(page, `${everyType}&type=${type}`);
    if (hotspots.length === 0) continue;
    picked = i;
    break;
  }
  expect(picked, 'the demo fleet has an event with a position').not.toBe(-1);

  const typed = new RegExp(`/v1/events/hotspots\\?.*type=${EVENT_TYPES[picked]}`);
  await page.route(typed, (route) => route.fulfill({ status: 500, json: { error: 'down' } }));
  await pane.getByRole('combobox', { name: 'Event type' }).click();
  // The field offers "All events", then every type in the contract's order.
  await page
    .getByRole('option')
    .nth(picked + 1)
    .click();
  const retry = pane.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeInViewport();
  await expect(pane.getByRole('listitem')).toHaveCount(0);

  await page.unroute(typed);
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(typed, async (route) => {
    await held;
    await route.continue();
  });
  const landed = page.waitForResponse(typed);
  await retry.click();
  await expect(retry).toHaveCount(0);
  // Asked again and not yet answered: the answer for every type does not come back.
  await expect(pane.getByRole('listitem')).toHaveCount(0);
  release();
  const { hotspots } = (await (await landed).json()) as EventHotspots;
  expect(hotspots.length).toBeGreaterThan(0);
  await expect(pane.getByRole('listitem')).toHaveCount(hotspots.length);
  await expect(pane.getByRole('listitem').first()).toContainText(hotspots[0]?.name ?? '');
});

test('a place picked on a layer since closed does not move the map again', async ({ page }) => {
  // An empty style, so the map is ready without a tile server.
  const style = { version: 8, sources: {}, layers: [] };
  await page.route(
    ({ hostname }) => hostname !== 'localhost',
    (route) => route.fulfill({ json: style }),
  );
  // Where the map stands is kept for coming back to it, once it has come to rest.
  const zoom = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem('fleet-map-view') ?? '{}').zoom ?? 0);
  await page.goto('/?hotspots=all');
  const pane = page.getByRole('region', { name: 'Event hotspots' });
  await pane.getByRole('listitem').first().getByRole('button').click();
  await expect.poll(zoom).toBeGreaterThan(14);
  const near = await zoom();
  await pane.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(zoom).toBeLessThan(near - 0.9);
  const left = await zoom();

  await page.getByRole('button', { name: 'Live', exact: true }).click();
  await expect(page).toHaveURL(/view=live/);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page).not.toHaveURL(/view=live/);
  await expect(page.locator('.maplibregl-marker').first()).toBeAttached();
  // The map has come to rest, and no place closed on an earlier layer moves it again.
  await expect(page.locator('[data-idle="true"]')).toBeAttached();
  expect(await zoom()).toBeCloseTo(left, 3);
});

test('the map and a report name the same densest places', async ({ page }) => {
  const { hotspots } = await read<EventHotspots>(page, '/v1/events/hotspots');
  const [densest] = hotspots;
  expect(densest).toBeDefined();
  expect(hotspots.length).toBeLessThanOrEqual(10);

  await page.goto('/?hotspots=all');
  const pane = page.getByRole('region', { name: 'Event hotspots' });
  await expect(pane.getByRole('listitem')).toHaveCount(hotspots.length);
  await expect(pane.getByRole('listitem').first()).toContainText(densest.name);

  await pane.getByRole('combobox', { name: 'Event type' }).click();
  await page.getByRole('option').nth(1).click();
  await expect(page).toHaveURL(/hotspotType=/);

  await page.goto('/reports/new');
  await page.getByRole('button', { name: /^Source/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: /^Group by/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Place', exact: true }).click();
  await expect(page.getByRole('table').last().getByRole('row').nth(1)).toContainText(
    /\d+\.\d{4}, \d+\.\d{4}/,
  );
  await expect(page.getByRole('row').filter({ hasText: 'No position' })).toHaveCount(0);
});
