import { describe, expect, it } from 'vitest';
import { HOUR_MS } from '@/domain/time';
import { recentred } from './selection';

describe('recentring the view on a selection out of sight', () => {
  const whole = { from: 0, to: 24 * HOUR_MS };
  const view = { from: 0, to: 6 * HOUR_MS };

  it('keeps the view inside the whole when the selection is near its end', () => {
    const next = { from: 23 * HOUR_MS + 58 * 60_000, to: 24 * HOUR_MS };
    expect(recentred(view, next, whole)).toEqual({ from: 18 * HOUR_MS, to: 24 * HOUR_MS });
  });

  it('keeps the view inside the whole when the selection is near its start', () => {
    const next = { from: 0, to: 60_000 };
    expect(recentred(view, next, whole)).toEqual({ from: 0, to: 6 * HOUR_MS });
  });

  it('centres the view on the selection when there is room either side', () => {
    const next = { from: 4 * HOUR_MS, to: 5 * HOUR_MS };
    expect(recentred(view, next, whole)).toEqual({
      from: HOUR_MS + 30 * 60_000,
      to: 7 * HOUR_MS + 30 * 60_000,
    });
  });
});
