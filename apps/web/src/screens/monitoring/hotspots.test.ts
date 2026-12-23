import { expect, it } from 'vitest';
import { resolve } from '@/domain/period';
import { spanOf, spanParam } from './hotspots';

it('reads a preset or two days from the address, and writes back what it read', () => {
  expect(spanOf('7d')).toEqual({ key: '7d', period: resolve('7d') });
  const own = spanOf('2026-12-01..2026-12-10');
  expect(own.key).toBeNull();
  expect(new Date(own.period.from).getDate()).toBe(1);
  expect(new Date(own.period.to).getDate()).toBe(10);
  for (const raw of ['7d', 'all', '2026-12-01..2026-12-10']) {
    const { key, period } = spanOf(raw);
    expect(spanParam(key, period)).toBe(raw);
  }
});

it('reads anything else as the last 30 days', () => {
  for (const raw of [
    '1',
    '2026-99-01..2026-12-10',
    '2026-12-01..2026-12-32',
    '2026-02-31..2026-03-10',
  ])
    expect(spanOf(raw)).toEqual({ key: '30d', period: resolve('30d') });
});
