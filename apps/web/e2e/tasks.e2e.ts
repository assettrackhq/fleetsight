import type { EventDetails, EventPage } from '@fleetsight-core/contract';
import { expect, test } from '@playwright/test';
import { read } from './read.ts';

test('an event opens with its clip on the way', async ({ page }) => {
  const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
  let filmed: string | undefined;
  for (const { event } of events) {
    const details = await read<EventDetails>(page, `/v1/events/${event.id}`);
    if (details.media.some((clip) => clip.status === 'pending')) {
      filmed = event.id;
      break;
    }
  }
  expect(filmed, 'the demo fleet files some events with a clip').toBeDefined();

  await page.goto(`/events/${filmed}`);
  await expect(page.getByText('The clip is still coming from the camera.')).toBeVisible();
});

test('a task is resolved from its card', async ({ page }) => {
  // The oldest card: the clip test above takes the newest one that has a clip.
  const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
  const card = events.at(-1)?.event;
  expect(card?.reviewStatus).toBe('new');

  await page.goto(`/events?open=${card?.id}`);
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible();
  await expect
    .poll(async () => (await read<EventDetails>(page, `/v1/events/${card?.id}`)).event.reviewStatus)
    .toBe('done');
});
