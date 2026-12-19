import { describe, expect, it } from 'vitest';
import { nextIndex } from './popup-keys';

describe('nextIndex', () => {
  it('starts at the first or last item when nothing in the list is focused', () => {
    expect(nextIndex('ArrowDown', -1, 3)).toBe(0);
    expect(nextIndex('ArrowUp', -1, 3)).toBe(2);
  });

  it('moves both ways and wraps at the ends', () => {
    expect(nextIndex('ArrowDown', 0, 3)).toBe(1);
    expect(nextIndex('ArrowDown', 2, 3)).toBe(0);
    expect(nextIndex('ArrowUp', 0, 3)).toBe(2);
    expect(nextIndex('ArrowUp', 1, 3)).toBe(0);
  });

  it('returns -1 for an empty list', () => {
    expect(nextIndex('ArrowDown', -1, 0)).toBe(-1);
  });
});
