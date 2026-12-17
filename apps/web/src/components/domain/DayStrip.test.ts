import { describe, expect, it } from 'vitest';
import { lastShown, moveStrip, shownMonthOf, swipeDays, swipeStart } from './DayStrip';

const TODAY = '2026-12-17';

describe('the day strip window', () => {
  it('pages with the arrows without snapping back to the picked day', () => {
    const pickedToday = { last: TODAY, picked: TODAY };
    const earlier = moveStrip(pickedToday, { kind: 'page', days: -4 }, 4, TODAY);
    expect(earlier).toEqual({ last: '2026-12-13', picked: TODAY });
    const later = moveStrip(earlier, { kind: 'page', days: 4 }, 4, TODAY);
    expect(later.last).toBe(TODAY);
  });

  it('never pages past today', () => {
    const state = { last: '2026-12-14', picked: '2026-12-10' };
    expect(moveStrip(state, { kind: 'page', days: 4 }, 4, TODAY).last).toBe(TODAY);
  });

  it('follows a picked day only when it falls outside the window', () => {
    const state = { last: TODAY, picked: '2026-12-15' };
    expect(moveStrip(state, { kind: 'pick', ymd: '2026-12-16' }, 4, TODAY)).toEqual({
      last: TODAY,
      picked: '2026-12-16',
    });
    expect(moveStrip(state, { kind: 'pick', ymd: '2026-12-10' }, 4, TODAY)).toEqual({
      last: lastShown('2026-12-10', 4, TODAY),
      picked: '2026-12-10',
    });
  });
});

describe('the month the calendar marks', () => {
  const scope = 'v1|2026-12-10';

  it('drops a browsed month when the day or the unit changes', () => {
    const browsed = { scope, month: '2026-08' };
    expect(shownMonthOf(browsed, scope, '2026-12-10')).toBe('2026-08');
    expect(shownMonthOf(browsed, 'v1|2026-12-11', '2026-12-11')).toBe('2026-12');
    expect(shownMonthOf(browsed, 'v2|2026-12-10', '2026-12-10')).toBe('2026-12');
    expect(shownMonthOf(null, scope, '2026-12-10')).toBe('2026-12');
  });
});

describe('swiping the strip', () => {
  it('ignores a mouse and a pointer that did not start the swipe', () => {
    expect(swipeStart(1, 'mouse', 100)).toBeNull();
    const touch = swipeStart(2, 'touch', 100);
    expect(touch).toEqual({ pointer: 2, x: 100 });
    expect(swipeDays(touch, 3, 180)).toBeNull();
    expect(swipeDays(touch, 2, 180)).toBe(-2);
    expect(swipeDays(null, 2, 180)).toBeNull();
  });
});
