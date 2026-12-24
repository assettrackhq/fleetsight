// A pressable chip on a touch screen: a 44px target as DESIGN.md section 3 asks of controls, with
// room between neighbours so one finger hits one chip.
import { expect, type Locator, test } from '@playwright/test';
import type { EventDetails, EventPage, Units } from '@routly/contract';
import { read } from './read.ts';

// Every pressable chip wears PRESSABLE_CHIP, whose mouse hit area is the after:-inset-1 pseudo-element.
const CHIPPED =
  'button[class*="after:-inset-1 "][class*="border-border"], a[class*="after:-inset-1 "][class*="border-border"]';

type Box = { name: string; x: number; y: number; w: number; h: number };

async function boxesOf(chips: Locator): Promise<Box[]> {
  return chips.evaluateAll((els) =>
    els
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '',
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
        };
      })
      .filter((b) => b.w > 0 && b.h > 0),
  );
}

async function expectFingerTargets(chips: Locator) {
  const boxes = await boxesOf(chips);
  expect(boxes.length, 'there are chips to measure').toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box.w, `${box.name} is wide enough for a finger`).toBeGreaterThanOrEqual(44);
    expect(box.h, `${box.name} is tall enough for a finger`).toBeGreaterThanOrEqual(44);
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const apart =
        a.x + a.w <= b.x + 0.01 ||
        b.x + b.w <= a.x + 0.01 ||
        a.y + a.h <= b.y + 0.01 ||
        b.y + b.h <= a.y + 0.01;
      expect(apart, `${a.name} and ${b.name} do not overlap`).toBe(true);
    }
  }
}

test.describe('a pressable chip on a touch screen', () => {
  test.use({ hasTouch: true });

  test('the unit picker chips are targets a finger hits and stay apart', async ({ page }) => {
    const { vehicles } = await read<Units>(page, '/v1/vehicles');
    const picked = vehicles.slice(0, 3);
    expect(picked.length).toBeGreaterThanOrEqual(2);
    await page.goto('/reports');
    await page.getByRole('button', { name: /^Units/ }).click();
    const popup = page.locator('[data-radix-popper-content-wrapper]');
    for (const unit of picked) {
      await popup.getByRole('button', { name: unit.name, exact: true }).click();
    }
    const chips = popup.locator(CHIPPED);
    await expect(chips).toHaveCount(picked.length);
    await expectFingerTargets(chips);
  });

  test('an event card chip is a target a finger hits and stays apart', async ({ page }) => {
    const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
    let found: EventDetails | undefined;
    for (const { event } of events) {
      const details = await read<EventDetails>(page, `/v1/events/${event.id}`);
      if (details.trip) {
        found = details;
        break;
      }
    }
    expect(found, 'the demo fleet files an event inside a trip').toBeDefined();
    await page.goto(`/events/${found!.event.id}`);
    const chips = page.locator(CHIPPED);
    await expect.poll(() => chips.count()).toBeGreaterThanOrEqual(2);
    await expectFingerTargets(chips);
  });

  test('an event chip on a media card is a target a finger hits', async ({ page }) => {
    await page.goto('/video/library');
    const chips = page.locator(CHIPPED);
    await expect(chips.first()).toBeVisible();
    await expectFingerTargets(chips);
  });
});
