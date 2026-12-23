import { describe, expect, it } from 'vitest';
import { bucketOf, idsIn } from './pure.js';

describe('idsIn', () => {
  const units = (...value: string[]) => ({ field: 'unitId', op: 'in' as const, value });

  it('names the units every condition allows', () => {
    expect(idsIn([units('a', 'b'), units('b', 'c')])).toEqual(['b']);
    expect(idsIn([units('a', 'b'), { all: [units('b')] }])).toEqual(['b']);
    expect(idsIn([{ field: 'unitId', op: '=', value: 'a' }, units('b')])).toEqual([]);
  });

  it('leaves every unit in scope when no condition has to hold', () => {
    expect(idsIn(undefined)).toBeUndefined();
    expect(idsIn([{ any: [units('a'), units('b')] }])).toBeUndefined();
    expect(idsIn([units()])).toEqual([]);
  });
});

describe('bucketOf', () => {
  const day = { field: 'day', time: true, unit: false } as const;

  it('keeps a local day string on its own date in a zone west of UTC', () => {
    expect(bucketOf({ day: '2026-03-10' }, day, 'America/New_York')).toBe('2026-03-10');
    expect(
      bucketOf({ day: '2026-03-10' }, { ...day, granularity: 'month' }, 'America/New_York'),
    ).toBe('2026-03');
    expect(
      bucketOf({ day: '2026-03-09' }, { ...day, granularity: 'week' }, 'America/New_York'),
    ).toBe('2026-W11');
    expect(
      bucketOf({ day: '2026-03-09' }, { ...day, granularity: 'weekday' }, 'America/New_York'),
    ).toBe('Mon');
  });

  it('still files a stamp by the wall clock of the zone', () => {
    const at = Date.parse('2026-03-10T02:00:00Z');
    expect(bucketOf({ day: at }, day, 'America/New_York')).toBe('2026-03-09');
  });
});
