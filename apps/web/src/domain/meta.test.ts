import { describe, expect, it } from 'vitest';
import { levelMeta } from './meta';

describe('levelMeta', () => {
  it('reads a severity as the level whose floor it reaches', () => {
    expect(levelMeta(10).tone).toBe('danger');
    expect(levelMeta(7).tone).toBe('danger');
    expect(levelMeta(6).tone).toBe('warning');
    expect(levelMeta(3).tone).toBe('info');
    expect(levelMeta(2).tone).toBe('neutral');
  });
});
