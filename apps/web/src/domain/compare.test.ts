import { describe, expect, it } from 'vitest';
import { compareOf, earlierOf } from './compare';

describe('the page comparison', () => {
  const day = { from: '2026-12-04T00:00:00.000Z', to: '2026-12-04T23:59:59.999Z' };
  const of = (q: string) => compareOf(new URLSearchParams(q), day, 31);

  it('is off unless the address names one', () => {
    expect(of('')).toEqual({ key: null, earlier: null });
    expect(of('compare=fortnight')).toEqual({ key: null, earlier: null });
  });

  it('reads a named comparison against the page period', () => {
    expect(of('compare=previous')).toEqual({
      key: 'previous',
      earlier: { from: '2026-12-03T00:00:00.000Z', to: '2026-12-03T23:59:59.999Z' },
    });
    expect(earlierOf({ from: '', to: '' }, 'previous')).toBeNull();
    expect(earlierOf(day, undefined)).toBeNull();
  });

  it('reads a year from an older link as the period before', () => {
    expect(of('compare=year')).toEqual(of('compare=previous'));
  });

  it('shifts the same days back a week or a calendar month, in local time', () => {
    const local = (y: number, m: number, d: number, end = false) =>
      new Date(y, m - 1, d, end ? 23 : 0, end ? 59 : 0, end ? 59 : 0, end ? 999 : 0).toISOString();
    const span = { from: local(2026, 11, 25), to: local(2026, 12, 2, true) };
    expect(earlierOf(span, 'week')).toEqual({
      from: local(2026, 11, 18),
      to: local(2026, 11, 25, true),
    });
    expect(earlierOf(span, 'month')).toEqual({
      from: local(2026, 10, 25),
      to: local(2026, 11, 2, true),
    });
    const march = { from: local(2026, 3, 31), to: local(2026, 3, 31, true) };
    expect(earlierOf(march, 'month')).toEqual({
      from: local(2026, 2, 28),
      to: local(2026, 2, 28, true),
    });
    expect(of('compare=month').key).toBe('month');
  });

  it('reads two ends of its own, refusing them out of order', () => {
    const a = '2026-11-01T00:00:00.000Z';
    const b = '2026-11-02T00:00:00.000Z';
    expect(of(`compareFrom=${a}&compareTo=${b}`)).toEqual({
      key: null,
      earlier: { from: a, to: b },
    });
    expect(of(`compareFrom=${b}&compareTo=${a}`).earlier).toBeNull();
  });
});
