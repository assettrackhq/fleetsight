// Two people of one organisation read the same trip in their own units: the owner in km/h and
// kilometres, a second viewer in mph and miles, chosen in Settings and applied at once.
import { expect, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { toDistance, toSpeed } from '@routly/contract';
import { read } from './read.ts';

const PASSWORD = 'e2e units password';

test('two people of one organisation read the same trip in their own units', async ({
  page,
  browser,
}) => {
  const pixel = await read<Units>(page, '/v1/vehicles');
  const unit = pixel.vehicles[0];
  if (!unit) throw new Error('the demo fleet has units');
  const email = `units-${Date.now().toString(36)}@example.com`;
  const invited = await page.request.post('/v1/users/invites', {
    data: { email, role: 'viewer' },
  });
  expect(invited.status()).toBe(201);
  const { id: inviteId, link } = (await invited.json()) as { id: string; link: string };
  let context: Awaited<ReturnType<typeof browser.newContext>> | null = null;
  try {
    const token = link.split('/join/')[1] ?? '';
    const joined = await page.request.post('/v1/users/join', {
      data: { token, name: 'Units Viewer', password: PASSWORD },
    });
    expect(joined.status()).toBe(201);
    await page.goto('/');
    const origin = new URL(page.url()).origin;
    context = await browser.newContext({
      baseURL: origin,
      storageState: { cookies: [], origins: [] },
    });
    const other = await context.newPage();
    await other.goto('/');
    await other.locator('#email').fill(email);
    await other.locator('#password').fill(PASSWORD);
    await other.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(other.getByRole('navigation')).toBeVisible();

    await other.goto('/settings/measurement');
    const dialog = other.locator('dialog');
    for (const [row, option] of [
      [/^Speed/, 'Miles per hour'],
      [/^Distance/, 'Miles'],
    ] as const) {
      const saved = other.waitForResponse(
        (r) => r.url().endsWith('/v1/auth/measurement') && r.request().method() === 'PUT',
      );
      await dialog.getByRole('button', { name: row }).click();
      await dialog.getByRole('button', { name: option, exact: true }).click();
      expect((await saved).status()).toBe(200);
    }
    await expect(dialog.getByRole('button', { name: /^Speed/ })).toContainText('Miles per hour');
    await expect(dialog.getByRole('button', { name: /^Distance/ })).toContainText('Miles');

    const openTrips = async (target: typeof page) => {
      await target.goto('/reports/trips');
      const table = target.getByRole('table').last();
      await expect(table.getByRole('columnheader', { name: /^Distance \(/ })).toBeVisible();
      const headers = await table.getByRole('columnheader').allTextContents();
      const row = table.getByRole('row').filter({ hasText: unit.name }).first();
      await expect(row).toBeVisible();
      const cells = await row.getByRole('cell').allTextContents();
      return { headers, cells };
    };

    const metric = await openTrips(page);
    const imperial = await openTrips(other);
    expect(metric.headers.find((h) => h.startsWith('Distance'))).toBe('Distance (km)');
    expect(metric.headers.find((h) => h.startsWith('Top speed'))).toBe('Top speed (km/h)');
    expect(imperial.headers.find((h) => h.startsWith('Distance'))).toBe('Distance (mi)');
    expect(imperial.headers.find((h) => h.startsWith('Top speed'))).toBe('Top speed (mph)');

    const column = (headers: string[], start: string) =>
      headers.findIndex((header) => header.startsWith(start));
    const began = column(metric.headers, 'Began');
    const ended = column(metric.headers, 'Ended');
    expect(began).toBeGreaterThanOrEqual(0);
    expect(imperial.cells[began]).toBe(metric.cells[began]);
    expect(imperial.cells[ended]).toBe(metric.cells[ended]);
    const km = Number(metric.cells[column(metric.headers, 'Distance')]);
    const top = Number(metric.cells[column(metric.headers, 'Top speed')]);
    expect(Number(imperial.cells[column(imperial.headers, 'Distance')])).toBeCloseTo(
      Number(toDistance(km, 'mi').toFixed(1)),
      0,
    );
    expect(Number(imperial.cells[column(imperial.headers, 'Top speed')])).toBe(
      Math.round(toSpeed(top, 'mph')),
    );
  } finally {
    await context?.close();
    const { users } = await read<{ users: { id: string; email: string }[] }>(page, '/v1/users');
    for (const user of users.filter((u) => u.email === email))
      await page.request.delete(`/v1/users/${user.id}`);
    await page.request.delete(`/v1/users/invites/${inviteId}`);
  }
});
