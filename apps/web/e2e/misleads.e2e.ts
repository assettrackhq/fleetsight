// Settings that say what they do before they do it: a shorter retention, a device type its ID does not
// fit, and the button at the foot of the invitation panel.
import { expect, test } from '@playwright/test';
import type { Settings } from '@routly/contract';
import { read } from './read.ts';

test('a shorter retention asks before it is saved, a longer one does not', async ({ page }) => {
  const kept = async () => (await read<Settings>(page, '/v1/settings')).retentionDays;
  const before = await kept();
  await page.request.put('/v1/settings', { data: { retentionDays: 90 } });
  try {
    await page.goto('/settings/general');
    const row = page.getByRole('group', { name: 'Keep video for' });
    await row.click();
    await page.getByRole('button', { name: 'A month', exact: true }).click();
    const question = page.getByRole('dialog', { name: /^Delete history from before / });
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(question).toBeHidden();
    expect(await kept()).toBe(90);

    await row.click();
    await page.getByRole('button', { name: 'A year', exact: true }).click();
    await expect.poll(kept).toBe(365);
    await expect(question).toBeHidden();

    await row.click();
    await page.getByRole('button', { name: 'Three months', exact: true }).click();
    await question.getByRole('button', { name: 'Keep less and delete' }).click();
    await expect.poll(kept).toBe(90);
  } finally {
    await page.request.put('/v1/settings', { data: { retentionDays: before } });
  }
});

test('a unit added as the wrong device gets its type and ID in one step', async ({ page }) => {
  const made = await page.request.post('/v1/vehicles', {
    data: { name: 'Wrong type', ident: '00D204C553', protocol: 'n9m', cameraChannels: 2 },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  try {
    await page.goto('/objects/units');
    await page.getByText('Wrong type', { exact: true }).click();
    await page.getByRole('group', { name: 'Device type' }).click();
    await page.getByRole('button', { name: /^Teltonika/ }).click();
    const step = page.getByRole('dialog', { name: /^Change to Teltonika/ });
    const save = step.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();
    await step.getByRole('textbox', { name: 'IMEI' }).fill('861702000000322');
    const sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await save.click();
    expect((await sent).postDataJSON()).toEqual({
      protocol: 'teltonika',
      ident: '861702000000322',
    });
    await expect(page.getByRole('button', { name: /^IMEI/ })).toContainText('861702000000322');
  } finally {
    await page.request.delete(`/v1/vehicles/${id}`);
  }
});

for (const [width, height] of [
  [1280, 720],
  [1440, 900],
  [1920, 1080],
]) {
  test(`the invitation panel opens with its button in view at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/settings/users');
    await page.getByRole('button', { name: 'Invite someone' }).click();
    await expect(page.getByRole('button', { name: 'Make a link' })).toBeInViewport({ ratio: 1 });
  });
}
