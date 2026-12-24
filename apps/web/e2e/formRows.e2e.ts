// The plain fields inside alert and form rows: units beside number fields, drafts on each
// keystroke and addresses kept as typed while the draft follows.
import { expect, type Page, test } from '@playwright/test';
import type { Alert, Units, Zone } from '@routly/contract';
import { measurementUnits } from '@routly/contract/plain';
import { read } from './read.ts';

const stamp = () => Math.random().toString(36).slice(2, 8);
const created: string[] = [];

async function makeAlert(page: Page, body: Record<string, unknown>): Promise<Alert> {
  const name = `Form row ${stamp()}`;
  const made = await page.request.post('/v1/alerts', {
    data: {
      name,
      level: 'low',
      enabled: true,
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { forAtLeastS: 3, ignoreUnderS: 1, cooldownMin: 5, capPerDay: 5 },
      edges: ['start'],
      actions: [{ kind: 'task', assignee: null, note: '' }],
      activeFrom: null,
      activeTo: null,
      ...body,
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const alert = (await made.json()) as Alert;
  created.push(alert.id);
  return alert;
}

test.afterEach(async ({ page }) => {
  for (const id of created.splice(0)) await page.request.delete(`/v1/alerts/${id}`).catch(() => {});
});

test('number fields show their units in alerts, trip dialogs and zone lengths', async ({
  page,
}) => {
  const me = await read<{ measurement: Parameters<typeof measurementUnits>[0] }>(
    page,
    '/v1/auth/me',
  );
  const units = measurementUnits(me.measurement);
  const alert = await makeAlert(page, {
    trigger: { kind: 'speed', test: 'above', above: 90 },
    actions: [
      {
        kind: 'video',
        channels: [1],
        beforeS: 10,
        afterS: 10,
        quality: 'sd',
        mode: 'when_online',
      },
    ],
  });
  await page.goto(`/settings/templates/alerts/${alert.id}`);
  const above = page.getByRole('textbox', { name: 'Above', exact: true });
  await expect(above).toHaveAccessibleDescription(units.speed);
  await expect(
    page.getByRole('textbox', { name: 'Longer than', exact: true }),
  ).toHaveAccessibleDescription('s');
  await expect(
    page.getByRole('textbox', { name: 'Ignore breaks under', exact: true }),
  ).toHaveAccessibleDescription('s');
  await expect(
    page.getByRole('textbox', { name: 'Cooldown', exact: true }),
  ).toHaveAccessibleDescription('min');
  await page.getByRole('button', { name: /^Video/ }).click();
  await expect(
    page.getByRole('textbox', { name: 'Before', exact: true }),
  ).toHaveAccessibleDescription('s');
  await expect(
    page.getByRole('textbox', { name: 'After', exact: true }),
  ).toHaveAccessibleDescription('s');

  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles.at(-1);
  if (!unit) throw new Error('the demo fleet has units');
  await page.goto(`/units/${unit.id}?tab=settings`);
  await page.getByRole('button', { name: /^Minimum moving speed/ }).click();
  const moving = page.getByRole('dialog', { name: 'Minimum moving speed', exact: true });
  await expect(
    moving.getByRole('textbox', { name: 'Minimum moving speed' }),
  ).toHaveAccessibleDescription(units.speed);
  await expect(moving.getByText(units.speed, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Minimum parking time/ }).click();
  const parking = page.getByRole('dialog', { name: 'Minimum parking time', exact: true });
  await expect(
    parking.getByRole('textbox', { name: 'Minimum parking time' }),
  ).toHaveAccessibleDescription('s');
  await page.keyboard.press('Escape');

  const tag = stamp();
  const made: Zone[] = [];
  for (const shape of [
    { kind: 'circle' as const, lat: 59.33, lon: 18.07, radiusM: 200 },
    {
      kind: 'line' as const,
      points: [
        { lat: 59.33, lon: 18.07 },
        { lat: 59.34, lon: 18.08 },
      ],
      widthM: 20,
    },
  ]) {
    const answered = await page.request.post('/v1/zones', {
      data: { name: `Metre zone ${tag} ${shape.kind}`, colour: '#2266cc', shape },
    });
    expect(answered.status(), await answered.text()).toBe(201);
    made.push((await answered.json()) as Zone);
  }
  try {
    for (const [zone, label] of [
      [made[0]!, 'Radius'],
      [made[1]!, 'Width'],
    ] as const) {
      await page.goto('/objects/zones');
      await page.getByText(zone.name, { exact: true }).click();
      const field = page.getByRole('textbox', { name: label, exact: true });
      await expect(field).toHaveAccessibleDescription('m');
      await expect(page.getByText('m', { exact: true }).first()).toBeVisible();
    }
  } finally {
    for (const zone of made) await page.request.delete(`/v1/zones/${zone.id}`);
  }
});

test('typing a number drafts it on every keystroke so Save can be pressed at once', async ({
  page,
}) => {
  const alert = await makeAlert(page, {});
  await page.goto(`/settings/templates/alerts/${alert.id}`);
  const field = page.getByRole('textbox', { name: 'Above', exact: true });
  await field.fill('');
  await field.pressSequentially('95');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith(`/v1/alerts/${alert.id}`) && r.request().method() === 'PUT',
  );
  await save.click();
  expect((await saved).status()).toBe(200);
  const kept = (await read<{ alerts: Alert[] }>(page, '/v1/alerts')).alerts.find(
    (a) => a.id === alert.id,
  );
  expect(kept?.trigger).toMatchObject({ above: 95 });
});

test('email addresses keep the typed text until the field is left while the draft follows', async ({
  page,
}) => {
  const alert = await makeAlert(page, {
    actions: [
      {
        kind: 'email',
        to: { userIds: [], roles: ['owner'], groupPeople: false },
        addresses: ['first@x.test'],
        subject: 'Subject',
        body: 'Body',
      },
    ],
  });
  await page.goto(`/settings/templates/alerts/${alert.id}`);
  await page.getByRole('button', { name: /^Email/ }).click();
  const field = page.getByRole('textbox', { name: 'Other addresses', exact: true });

  await field.fill('');
  await field.pressSequentially('a@x.test,b@x.test');
  await expect(field).toHaveValue('a@x.test,b@x.test');

  await field.fill('');
  await field.pressSequentially('a@x.test;b@x.test');
  await expect(field).toHaveValue('a@x.test;b@x.test');

  // Edit the first address in the middle of the text.
  const first = 'a@x.test';
  const rest = ';b@x.test';
  let value = `${first}${rest}`;
  const target = first.indexOf('.') + 1;
  for (let moves = 0; moves < value.length - target; moves += 1) await field.press('ArrowLeft');
  await field.pressSequentially('z');
  value = `${first.slice(0, target)}z${first.slice(target)}${rest}`;
  await expect(field).toHaveValue(value);
  const edited = value;

  const saved = page.waitForResponse(
    (r) => r.url().endsWith(`/v1/alerts/${alert.id}`) && r.request().method() === 'PUT',
  );
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  expect((await saved).status()).toBe(200);
  const after = (await read<{ alerts: Alert[] }>(page, '/v1/alerts')).alerts.find(
    (a) => a.id === alert.id,
  );
  expect(after?.actions[0]).toMatchObject({ addresses: [edited.split(';')[0], 'b@x.test'] });

  // Delete the second address one key at a time, with a comma between them.
  if (!(await field.isVisible())) {
    await page.getByRole('button', { name: /^Email/ }).click();
  }
  await field.fill('');
  await field.pressSequentially('c@x.test,d@x.test');
  await expect(field).toHaveValue('c@x.test,d@x.test');
  let typed = 'c@x.test,d@x.test';
  while (typed.length > 'c@x.test'.length) {
    await field.press('Backspace');
    typed = typed.slice(0, -1);
    await expect(field).toHaveValue(typed);
  }
  await expect(field).toHaveValue('c@x.test');
  const savedOne = page.waitForResponse(
    (r) => r.url().endsWith(`/v1/alerts/${alert.id}`) && r.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await savedOne).status()).toBe(200);
  const single = (await read<{ alerts: Alert[] }>(page, '/v1/alerts')).alerts.find(
    (a) => a.id === alert.id,
  );
  expect(single?.actions[0]).toMatchObject({ addresses: ['c@x.test'] });
});

test('a number the form caps or rounds shows as kept once the field is left', async ({ page }) => {
  const alert = await makeAlert(page, {
    timing: { forAtLeastS: 3, ignoreUnderS: 1, cooldownMin: 5, capPerDay: 5 },
    actions: [
      {
        kind: 'video',
        channels: [1],
        beforeS: 30,
        afterS: 10,
        quality: 'sd',
        mode: 'when_online',
      },
    ],
  });
  await page.goto(`/settings/templates/alerts/${alert.id}`);
  const longer = page.getByRole('textbox', { name: 'Longer than', exact: true });
  await longer.fill('3.4');
  await expect(longer).toHaveValue('3.4');
  await longer.press('Tab');
  await expect(longer).toHaveValue('3');
  // Emptied, it holds zero and says so.
  await longer.fill('');
  await longer.press('Tab');
  await expect(longer).toHaveValue('0');
  // Text that is no number goes back to what is kept.
  await longer.fill('soon');
  await longer.press('Tab');
  await expect(longer).toHaveValue('0');

  await page.getByRole('button', { name: /^Video/ }).click();
  const before = page.getByRole('textbox', { name: 'Before', exact: true });
  await before.fill('300');
  await before.press('Tab');
  await expect(before).toHaveValue('30');
  await before.fill('12');
  await before.press('Tab');
  await expect(before).toHaveValue('12');
});
