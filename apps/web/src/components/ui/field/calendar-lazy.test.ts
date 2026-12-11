import { describe, expect, it } from 'vitest';
import { CELL_REM, holdSize, weeksOf } from './calendar-lazy';
import { CALENDAR } from './shared';

describe('the calendar placeholder', () => {
  it('is drawn on the same cell as the calendar', () => {
    expect(CALENDAR.day).toContain(`size-${CELL_REM * 4}`);
    expect(CALENDAR.weekday).toContain(`size-${CELL_REM * 4}`);
    expect(CALENDAR.month_caption).toContain(`h-${CELL_REM * 4}`);
  });

  it('counts the rows of a Monday-first month', () => {
    expect(weeksOf(new Date(2027, 1, 1))).toBe(4);
    expect(weeksOf(new Date(2026, 1, 1))).toBe(5);
    expect(weeksOf(new Date(2026, 11, 1))).toBe(5);
    expect(weeksOf(new Date(2026, 7, 1))).toBe(6);
  });

  it('holds one month at seven cells wide, and two at fourteen plus the gap', () => {
    const one = holdSize(new Date(2026, 11, 1), 1);
    expect(one.width).toBe(14);
    expect(one.height).toBe(4.25 + 5 * 2);
    const two = holdSize(new Date(2026, 11, 1), 2);
    expect(two.width).toBe(29.5);
    expect(two.narrowWidth).toBe(14);
    expect(two.narrowHeight).toBeGreaterThan(two.height);
  });
});
