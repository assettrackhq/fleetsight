import { describe, expect, it } from 'vitest';
import { earlierOf } from '@/domain/compare';
import { carriedOf, START } from './custom-panel';
import { changeOf } from './number';

describe('the number card', () => {
  it('compares with the period of the same length that ends where this one starts', () => {
    const day = { from: '2026-12-04T00:00:00.000Z', to: '2026-12-04T23:59:59.999Z' };
    expect(earlierOf(day, 'previous')).toEqual({
      from: '2026-12-03T00:00:00.000Z',
      to: '2026-12-03T23:59:59.999Z',
    });
    expect(earlierOf({ from: '', to: '' }, 'previous')).toBeNull();
    expect(earlierOf(day, undefined)).toBeNull();
  });

  it('says the change in whole percent, and nothing over a zero', () => {
    expect(changeOf(133.6, 118.2)).toBe(13);
    expect(changeOf('96', 100)).toBe(-4);
    expect(changeOf(5, 0)).toBeNull();
    expect(changeOf(5, undefined)).toBeNull();
  });

  it("keeps a trips preset's own condition out of the panel", () => {
    expect(carriedOf(START)).toBe(1);
    expect(carriedOf({ ...START, query: { ...START.query!, filter: [] } })).toBe(0);
  });
});
