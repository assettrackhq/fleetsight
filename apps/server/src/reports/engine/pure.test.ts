import { describe, expect, it } from 'vitest';
import { bucketOf } from './pure.js';

describe('bucketOf', () => {
  const day = { field: 'day', time: true, unit: false } as const;

  it('keeps a local day string on its own date in a zone west of UTC', () => {
    expect(bucketOf({ day: '2026-03-10' }, day, 'America/New_York')).toBe('2026-03-10');
    expect(
      bucketOf({ day: '2026-03-10' }, { ...day, granularity: 'month' }, 'America/New_York'),
    ).toBe('2026-03');
    expect(
      bucketOf({ day: '2026-03-09' }, { ...day, granularity: 'week' }, 'America/New_York'),
    ).toBe('2026-W11');
    expect(
      bucketOf({ day: '2026-03-09' }, { ...day, granularity: 'weekday' }, 'America/New_York'),
    ).toBe('Mon');
  });

  it('still files a stamp by the wall clock of the zone', () => {
    const at = Date.parse('2026-03-10T02:00:00Z');
    expect(bucketOf({ day: at }, day, 'America/New_York')).toBe('2026-03-09');
  });
});
