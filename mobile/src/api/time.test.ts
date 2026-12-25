import { describe, expect, it } from 'vitest';
import { dayWindow } from './time';

describe('local day windows', () => {
  it('rejects a nonexistent day instead of forwarding its rollover', () => {
    expect(() => dayWindow('2026-02-30')).toThrow('YYYY-MM-DD');
    expect(() => dayWindow('2025-02-29')).toThrow('YYYY-MM-DD');
    expect(dayWindow('2028-02-29').from).toBe('2028-02-28T23:00:00.000Z');
  });

  it('uses 23 hours when Berlin moves its clocks forward', () => {
    expect(dayWindow('2026-03-29')).toEqual({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T21:59:59.999Z',
    });
  });

  it('uses 25 hours when Berlin moves its clocks back', () => {
    expect(dayWindow('2026-10-25')).toEqual({
      from: '2026-10-24T22:00:00.000Z',
      to: '2026-10-25T22:59:59.999Z',
    });
  });

  it('crosses the UTC date boundary at both ends of a summer day', () => {
    expect(dayWindow('2026-07-01')).toEqual({
      from: '2026-06-30T22:00:00.000Z',
      to: '2026-07-01T21:59:59.999Z',
    });
  });
});
