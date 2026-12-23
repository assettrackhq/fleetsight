// An alert from the owner's side: a speed alert on one unit made in Settings with a task and a pop-up,
// a speeding run fed through the ingest a gateway posts to, its card on the board and its firing in
// Log → Alerts with the way to the card, the same run found again by the panel's Test, then the
// alert switched off from the table.

import { expect, test } from '@playwright/test';
import type { Alert, AlertFirings, Alerts, EventPage, Units, Zone } from '@routly/contract';
import { read } from './read.ts';

// A name of its own, so the demo's alerts and a rerun on the same stand never meet this one.
const NAME = `Speeding probe ${Date.now().toString(36)}`;
const S = 1_000;

const dropAlerts = async (page: Parameters<typeof read>[0], name: string) => {
  const { alerts } = await read<Alerts>(page, '/v1/alerts');
  for (const a of alerts.filter((x) => x.name === name))
    await page.request.delete(`/v1/alerts/${a.id}`);
};

test('a speed alert puts a card on the board, shows its firing and is switched off', async ({
  page,
}) => {
  // Its firing waits for the firings job, which runs every ten seconds.
  test.slow();
  // The other specs change units' settings and sensors, never their positions.
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[1];
  if (!unit) throw new Error('the demo fleet has three units');

  try {
    await page.goto('/settings/templates/alerts');
    await page.getByRole('button', { name: 'New alert', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/templates\/alerts\/new$/);
    await page.getByRole('textbox', { name: 'Name' }).fill(NAME);
    await page.getByRole('button', { name: /^Units/ }).click();
    await page.getByRole('button', { name: unit.name, exact: true }).click();
    await page.keyboard.press('Escape');
    const number = async (label: string, value: string) => {
      await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
      await page.getByRole('textbox', { name: label }).fill(value);
      await page.getByRole('textbox', { name: label }).press('Enter');
    };
    await number('Above', '80');
    await number('Longer than', '3');
    await expect(page.getByRole('button', { name: /^Above/ })).toContainText('80 km/h');
    await expect(page.getByRole('button', { name: /^Longer than/ })).toContainText('3 s');
    // A new alert comes with a task; the pop-up opens one step down, where Save sends the whole alert.
    await page.getByRole('button', { name: 'Add action' }).click();
    await page.getByRole('button', { name: 'Pop-up', exact: true }).click();
    await page.getByRole('button', { name: /^To/ }).click();
    // The role, listed ahead of the person of the same name; the picker, not the sidebar's user button.
    await page
      .locator('[data-radix-popper-content-wrapper]')
      .getByRole('button', { name: 'Owner', exact: true })
      .first()
      .click();
    await page.keyboard.press('Escape');
    const made = page.waitForResponse(
      (r) => r.url().endsWith('/v1/alerts') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const alert = (await (await made).json()) as Alert;
    await expect(page).toHaveURL(new RegExp(`/settings/templates/alerts/${alert.id}$`));
    expect(alert.units.unitIds).toEqual([unit.id]);
    expect(alert.trigger).toEqual({ kind: 'speed', test: 'above', above: 80 });
    expect(alert.timing.forAtLeastS).toBe(3);
    expect(alert.actions.map((a) => a.kind)).toEqual(['task', 'popup']);

    // Ten seconds at 110 km/h from where the unit stands, stamped after the alert was saved: the alert
    // listens from then on, and a fix a few seconds ahead of the server's clock is still taken.
    const from = Date.parse(alert.createdAt) + S;
    const positions = Array.from({ length: 11 }, (_, s) => ({
      ident: unit.ident,
      timestamp: new Date(from + s * S).toISOString(),
      receivedAt: new Date(from + s * S).toISOString(),
      'position.latitude': unit.position.latitude + s * 0.0003,
      'position.longitude': unit.position.longitude,
      'position.altitude': 20,
      'position.speed': 110,
      'position.direction': 0,
      // Status word: ACC on (bit 0) and positioned (bit 1).
      params: { 'position.valid': true, 'jt808.status': 3 },
    }));
    const fed = await page.request.post('/v1/ingest', {
      data: { gateway: 'e2e', sentAt: new Date().toISOString(), positions },
    });
    expect(fed.status()).toBe(202);

    const firings = `/v1/alerts/${alert.id}/firings`;
    await expect
      .poll(
        async () => {
          const [firing] = (await read<AlertFirings>(page, firings)).firings;
          return firing?.actions.map((a) => `${a.kind} ${a.status}`);
        },
        { timeout: 60 * S },
      )
      .toEqual(['task done', 'popup done']);
    const [firing] = (await read<AlertFirings>(page, firings)).firings;
    const card = firing?.actions[0]?.result?.eventId as string;
    expect(firing?.status).toBe('fired');
    expect(firing?.unitName).toBe(unit.name);

    // The card is stamped at the fix that fired it, which runs ahead of the clock, and the board lists
    // nothing later than now: wait for the clock to pass it. The runner and the server share one clock.
    const due = Date.parse(firing?.at ?? '') + S - Date.now();
    if (due > 0) await page.waitForTimeout(due);
    const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
    expect(events.some((r) => r.event.id === card)).toBe(true);
    await page.goto('/events');
    await expect(page.locator(`a[href*="open=${card}"]`).first()).toBeVisible();

    await page.goto('/settings/templates/alerts');
    await page.getByRole('link', { name: 'View alert log' }).click();
    await expect(page).toHaveURL(/\/log\/alerts/);
    const row = page.getByRole('row').filter({ hasText: NAME });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(unit.name);
    await expect(row).toContainText('Task');
    await expect(row).toContainText('Pop-up');
    await row.getByRole('link', { name: 'Card' }).click();
    await expect(page).toHaveURL(`/events/${card}`);

    // The test reads the unit's stored history, so the run fed above fires again, written nowhere.
    await page.goto('/settings/templates/alerts');
    await page.getByRole('row').filter({ hasText: NAME }).click();
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Unit/ })).toContainText(unit.name);
    await expect(page.getByRole('button', { name: /^Days/ })).toContainText('1');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByRole('cell', { name: 'Fired', exact: true })).toHaveCount(1);

    await page.goto('/settings/templates/alerts');
    const on = page.getByRole('checkbox', { name: NAME });
    await expect(on).toBeChecked();
    const kept = page.waitForResponse(
      (r) => r.url().endsWith(`/v1/alerts/${alert.id}`) && r.request().method() === 'PUT',
    );
    // The input is the switch's hidden half; the track is what a person clicks.
    await page.locator('label').filter({ has: on }).click();
    expect((await kept).status()).toBe(200);
    await expect(on).not.toBeChecked();
    await page.reload();
    await expect(on).not.toBeChecked();
    const { alerts } = await read<Alerts>(page, '/v1/alerts');
    expect(alerts.find((a) => a.id === alert.id)?.enabled).toBe(false);
  } finally {
    await dropAlerts(page, NAME);
  }
});

test('a zone alert is made from the panel and reads inside its zone', async ({ page }) => {
  const label = Date.now().toString(36);
  const made = await page.request.post('/v1/zones', {
    data: {
      name: `Yard ${label}`,
      colour: '#2266cc',
      shape: { kind: 'circle', lat: 59.33, lon: 18.07, radiusM: 200 },
    },
  });
  expect(made.status()).toBe(201);
  const zone = (await made.json()) as Zone;
  const name = `Zone probe ${label}`;
  try {
    await page.goto('/settings/templates/alerts');
    await page.getByRole('button', { name: 'New alert', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill(name);
    await page.getByRole('button', { name: /^Trigger/ }).click();
    await page.getByRole('button', { name: 'Zone', exact: true }).click();
    await page.getByRole('button', { name: /^Zones/ }).click();
    await page.getByRole('button', { name: zone.name, exact: true }).click();
    await page.keyboard.press('Escape');
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/v1/alerts') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved).status()).toBe(201);
    await expect(page).toHaveURL(/\/settings\/templates\/alerts\/(?!new$)[a-z0-9]+$/);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/templates\/alerts$/);
    await expect(page.getByRole('row').filter({ hasText: name })).toContainText(
      `Inside ${zone.name}`,
    );
  } finally {
    const { alerts } = await read<Alerts>(page, '/v1/alerts');
    for (const a of alerts.filter((x) => x.name === name))
      await page.request.delete(`/v1/alerts/${a.id}`);
    await page.request.delete(`/v1/zones/${zone.id}`);
  }
});

test('a saved webhook shows its signing secret and rolls it, keeping the old one a while', async ({
  page,
}) => {
  const name = `Webhook probe ${Date.now().toString(36)}`;
  const url = `https://hooks.example.com/${Date.now().toString(36)}`;
  const made = await page.request.post('/v1/alerts', {
    data: {
      name,
      level: 'low',
      trigger: { kind: 'speed', test: 'above', above: 200 },
      timing: { forAtLeastS: 0 },
      edges: ['start'],
      actions: [{ kind: 'webhook', url }],
    },
  });
  expect(made.status()).toBe(201);
  try {
    await page.goto('/settings/templates/alerts');
    await page.getByRole('row').filter({ hasText: name }).click();
    await page.getByRole('button', { name: /^Webhook/ }).click();
    await page.getByRole('button', { name: /^Signing secret/ }).click();
    const secret = page.getByRole('button', { name: /^Signing secret/ });
    await expect(secret).toContainText(/whsec_[A-Za-z0-9+/]{43}=/);
    const before = await secret.textContent();
    await page.getByRole('button', { name: /^Roll secret/ }).click();
    await expect(page.getByRole('button', { name: /^Roll secret/ })).toContainText(
      'The old secret also signs until',
    );
    await expect(secret).not.toHaveText(before ?? '');
  } finally {
    await dropAlerts(page, name);
  }
});
