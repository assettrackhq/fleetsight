import { describe, expect, it } from 'vitest';
import { steppedPart, typedPart } from './time';

describe('a moment field part', () => {
  it('reads a typed number only when it is a whole part in range', () => {
    expect(typedPart('30', 59)).toBe(30);
    expect(typedPart('0', 23)).toBe(0);
    expect(typedPart('60', 59)).toBeNull();
    expect(typedPart('', 59)).toBeNull();
    expect(typedPart(null, 59)).toBeNull();
  });

  it('steps from the typed draft so the step replaces it', () => {
    expect(steppedPart('30', 5, 1, 59)).toBe(31);
    expect(steppedPart('30', 5, -1, 59)).toBe(29);
  });

  it('steps from the shown value when there is no valid draft', () => {
    expect(steppedPart(null, 5, 1, 59)).toBe(6);
    expect(steppedPart('99', 5, 1, 59)).toBe(6);
    expect(steppedPart('', 5, -1, 59)).toBe(4);
  });
});
