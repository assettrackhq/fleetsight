import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CELL_REM, holdSize, weeksOf } from './calendar-lazy';
import { CALENDAR } from './shared';

describe('the calendar placeholder', () => {
  it('is drawn on the same cell as the calendar', () => {
    expect(CALENDAR.day).toContain('size-control');
    expect(CALENDAR.weekday).toContain('size-control');
    expect(CALENDAR.month_caption).toContain('h-control');
    const css = readFileSync(join(import.meta.dirname, '../../../styles/index.css'), 'utf8');
    expect(css).toMatch(/--spacing-control:\s*2rem;/);
    expect(CELL_REM).toBe(2);
  });

  it('keeps the day button and the arrows at the control size', () => {
    for (const part of ['day_button', 'button_previous', 'button_next'] as const)
      expect(CALENDAR[part]).toMatch(/(^| )size-control( |$)/);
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
