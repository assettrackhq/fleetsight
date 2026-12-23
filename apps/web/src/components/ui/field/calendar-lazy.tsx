import { type CSSProperties, lazy, Suspense } from 'react';
import type { DayCalendarProps, RangeCalendarProps } from './calendar.js';
import { calendarDayOf } from './typed.js';

const load = () => import('./calendar.js');
const Day = lazy(() => load().then((m) => ({ default: m.DayCalendar })));
const Range = lazy(() => load().then((m) => ({ default: m.RangeCalendar })));

/**
 * react-day-picker and date-fns are a hundred kilobytes that only an open popup needs, so the
 * calendar is its own download. A trigger calls this when the pointer or focus reaches it, and the
 * popup then opens on a calendar that is already here.
 */
export const preloadCalendar = () => {
  // A failed preload is not shown; opening the popup loads the chunk again.
  void load().catch(() => undefined);
};

/** The size of one day cell, in rem: `size-control` in `CALENDAR`, which calendar-lazy.test.ts holds. */
export const CELL_REM = 2;
/** The gap between two months side by side: `gap-6` on `months` of the range calendar. */
const MONTHS_GAP_REM = 1.5;
/** The caption row (`h-control`), the grid's top margin (`mt-1`) and the weekday row (`size-control`). */
const HEAD_REM = 2 * CELL_REM + 0.25;

/** Rows of day cells a month needs when weeks start on Monday and outside days fill them. */
export function weeksOf(month: Date): number {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return Math.ceil((((first.getDay() + 6) % 7) + days) / 7);
}

/**
 * What the calendar will occupy, so the popup does not jump when it arrives. Two months sit side
 * by side, and stack (with the same gap) below the `sm` breakpoint.
 */
export function holdSize(month: Date, months: 1 | 2) {
  const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  const one = HEAD_REM + weeksOf(month) * CELL_REM;
  const wide = HEAD_REM + Math.max(weeksOf(month), weeksOf(next)) * CELL_REM;
  const stacked = one + MONTHS_GAP_REM + HEAD_REM + weeksOf(next) * CELL_REM;
  const column = 7 * CELL_REM;
  return months === 1
    ? { height: one, width: column, narrowHeight: one, narrowWidth: column }
    : {
        height: wide,
        width: 2 * column + MONTHS_GAP_REM,
        narrowHeight: stacked,
        narrowWidth: column,
      };
}

const Hold = ({ month, months }: { month: Date; months: 1 | 2 }) => {
  const size = holdSize(month, months);
  return (
    <div
      className="h-(--h) w-(--w) max-sm:h-(--hn) max-sm:w-(--wn)"
      style={
        {
          '--h': `${size.height}rem`,
          '--w': `${size.width}rem`,
          '--hn': `${size.narrowHeight}rem`,
          '--wn': `${size.narrowWidth}rem`,
        } as CSSProperties
      }
    />
  );
};

export function LazyDayCalendar(props: DayCalendarProps) {
  const month = props.picked ?? props.to ?? props.from ?? calendarDayOf(new Date(), props.zone);
  return (
    <Suspense fallback={<Hold month={month} months={1} />}>
      <Day {...props} />
    </Suspense>
  );
}

export function LazyRangeCalendar(props: RangeCalendarProps) {
  return (
    <Suspense fallback={<Hold month={props.month} months={2} />}>
      <Range {...props} />
    </Suspense>
  );
}
