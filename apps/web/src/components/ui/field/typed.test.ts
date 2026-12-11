import { describe, expect, it } from 'vitest';
import { parseTyped, typedDay } from './typed.js';

describe('parseTyped', () => {
  it('reads the locale order', () => {
    expect(parseTyped('11/17/2026', 'en-US')).toEqual(new Date(2026, 10, 17));
    expect(parseTyped('17/11/2026', 'en-GB')).toEqual(new Date(2026, 10, 17));
    expect(parseTyped('17.11.2026', 'de-DE')).toEqual(new Date(2026, 10, 17));
  });

  it('takes any separator and unpadded numbers', () => {
    expect(parseTyped('1-2-2026', 'en-US')).toEqual(new Date(2026, 0, 2));
  });

  it('refuses partial and impossible days', () => {
    expect(parseTyped('11/17', 'en-US')).toBeUndefined();
    expect(parseTyped('11/17/202', 'en-US')).toBeUndefined();
    expect(parseTyped('11/31/2026', 'en-US')).toBeUndefined();
    expect(parseTyped('17/11/2026', 'en-US')).toBeUndefined();
    expect(parseTyped('', 'en-US')).toBeUndefined();
  });

  it('reads back what typedDay writes', () => {
    const day = new Date(2026, 1, 28);
    for (const locale of ['en-US', 'en-GB', 'de-DE', 'sv-SE', 'ja-JP']) {
      expect(parseTyped(typedDay(day, locale), locale)).toEqual(day);
    }
  });
});
