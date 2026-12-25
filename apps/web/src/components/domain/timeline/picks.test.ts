import { describe, expect, it } from 'vitest';
import { withPick } from './picks.js';

const five = ['a', 'b', 'c', 'd', 'e'].map((key, slot) => ({ key, slot }));

describe('a sensor opened from elsewhere', () => {
  it('joins the picks and takes none of them off', () => {
    expect(withPick([{ key: 'speed', slot: 0 }], 'fuel')).toEqual([
      { key: 'speed', slot: 0 },
      { key: 'fuel', slot: 1 },
    ]);
    expect(withPick(five, 'c')).toBe(five);
  });

  it('takes the place and hue of the oldest when every hue is worn', () => {
    expect(withPick(five, 'f').map((p) => p.key)).toEqual(['b', 'c', 'd', 'e', 'f']);
    expect(withPick(five, 'f').at(-1)).toEqual({ key: 'f', slot: 0 });
  });
});
