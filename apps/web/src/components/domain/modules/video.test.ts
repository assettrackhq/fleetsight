import { describe, expect, it } from 'vitest';
import { toggleWatched } from './video';

describe('picking watched cameras', () => {
  it('orders camera numbers numerically and toggles them off', () => {
    expect(toggleWatched([1, 2], 10)).toEqual([1, 2, 10]);
    expect(toggleWatched([1, 10], 10)).toEqual([1]);
    expect(toggleWatched([], 2)).toEqual([2]);
  });
});
