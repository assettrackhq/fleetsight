import { dayIn } from '@routly/contract/plain';
import { expect, it } from 'vitest';
import { dayAt } from '@/format';

it('gives two readers the correct local moment and named day for one identical stored UTC instant', () => {
  const at = '2026-03-01T00:30:00.000Z';
  const instant = new Date(at).getTime();
  expect(dayAt(at, 'America/New_York')).toBe('28 Feb, 19:30');
  expect(dayIn(instant, 'America/New_York')).toBe('2026-02-28');
  expect(dayAt(at, 'Asia/Tokyo')).toBe('1 Mar, 09:30');
  expect(dayIn(instant, 'Asia/Tokyo')).toBe('2026-03-01');
});
