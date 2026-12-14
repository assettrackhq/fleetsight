import { describe, expect, it } from 'vitest';
import { channelFor, formulasPatch } from './formulas';

const lens = { type: 'lensCovered' as const, channel: 2, formulas: ['a'] };
const custom = { type: 'custom' as const, channel: null, formulas: ['a'] };

describe('channelFor', () => {
  it('keeps the channel of a lens covered entry of one formula, and names none for several', () => {
    expect(channelFor(lens, ['a'])).toBe(2);
    expect(channelFor(lens, ['a', 'b'])).toBeNull();
    expect(channelFor({ ...lens, channel: null }, ['a'])).toBeNull();
    expect(channelFor(custom, ['a', 'b'])).toBeNull();
  });
});

describe('formulasPatch', () => {
  it('sends nothing when the kept formulas are the saved ones, or none is left', () => {
    expect(formulasPatch(lens, [' a ', ''])).toBeNull();
    expect(formulasPatch(lens, ['', ' '])).toBeNull();
  });

  it('sends the channel only when the formulas change it', () => {
    expect(formulasPatch(custom, ['a', 'b'])).toEqual({ formulas: ['a', 'b'] });
    expect(formulasPatch(lens, ['b'])).toEqual({ formulas: ['b'] });
    expect(formulasPatch(lens, ['a', 'b'])).toEqual({ formulas: ['a', 'b'], channel: null });
  });
});
