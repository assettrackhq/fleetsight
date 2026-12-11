import { describe, expect, it } from 'vitest';
import { bound } from './query';

describe('bound', () => {
  it('reads epoch milliseconds, days and ISO moments as ISO', () => {
    expect(bound('0', false)).toBe('1970-01-01T00:00:00.000Z');
    expect(bound('2026-12-08', true)).toBe('2026-12-08T23:59:59.999Z');
    expect(bound('2026-12-08', false)).toBe('2026-12-08T00:00:00.000Z');
    expect(bound('2026-12-08T10:00:00.000Z', false)).toBe('2026-12-08T10:00:00.000Z');
    expect(bound(null, true)).toBe('');
  });
});
