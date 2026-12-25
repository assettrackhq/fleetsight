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

  it('does not include the next day when a local midnight DST jump normalizes to 01:00', () => {
    const previous = process.env.TZ;
    process.env.TZ = 'America/Santiago';
    try {
      expect(dayWindow('2026-09-06')).toEqual({
        from: '2026-09-06T04:00:00.000Z',
        to: '2026-09-07T02:59:59.999Z',
      });
    } finally {
      process.env.TZ = previous;
    }
  });

  it('retains the validated year for a day between 0000 and 0099', () => {
    expect(dayWindow('0050-01-01')).toEqual({
      from: '0049-12-31T23:06:32.000Z',
      to: '0050-01-01T23:06:31.999Z',
    });
  });

  it('retains the next year for a low-year December 31', () => {
    expect(dayWindow('0050-12-31')).toEqual({
      from: '0050-12-30T23:06:32.000Z',
      to: '0050-12-31T23:06:31.999Z',
    });
  });

  it('crosses the UTC date boundary at both ends of a summer day', () => {
    expect(dayWindow('2026-07-01')).toEqual({
      from: '2026-06-30T22:00:00.000Z',
      to: '2026-07-01T21:59:59.999Z',
    });
  });
});
