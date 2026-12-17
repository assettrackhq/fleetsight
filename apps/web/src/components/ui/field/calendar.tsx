import { useEffect, useRef } from 'react';
import { type DateRange, DayPicker } from 'react-day-picker';
import { CALENDAR } from './shared.js';
import { formatDay } from './typed.js';

export interface DayCalendarProps {
  picked: Date | undefined;
  from: Date | undefined;
  to: Date | undefined;
  marked: Set<string> | undefined;
  onPick: (day: Date) => void;
  onMonth: ((month: Date) => void) | undefined;
}

/**
 * Radix puts focus on the first control of a popup as it opens. When the calendar is still being
 * fetched that is the popup itself or a control below the calendar, so once the calendar is here
 * the first of its own controls takes the focus, as it would have done when it was already there.
 */
function useFirstFocus() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const popup = root.current?.closest('[role="dialog"]');
    const at = document.activeElement;
    if (popup?.contains(at) && !root.current?.contains(at)) {
      root.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
    }
  }, []);
  return root;
}

/** One month, one day picked; the arrows stop at the months that hold a day one may pick. */
export function DayCalendar({ picked, from, to, marked, onPick, onMonth }: DayCalendarProps) {
  const root = useFirstFocus();
  const opened = picked ?? to;
  // DayPicker does not report the month it mounts on, so the marks and the grid would disagree.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reported once for the month the calendar opens on
  useEffect(() => {
    if (opened) onMonth?.(opened);
  }, []);
  return (
    <div ref={root}>
      <DayPicker
        mode="single"
        selected={picked}
        defaultMonth={picked ?? to}
        weekStartsOn={1}
        showOutsideDays
        startMonth={from}
        endMonth={to}
        disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]}
        onSelect={(day) => day && onPick(day)}
        onMonthChange={onMonth}
        modifiers={marked ? { marked: (d: Date) => marked.has(formatDay(d)) } : undefined}
        modifiersClassNames={{
          marked:
            '[&>button]:relative [&>button]:after:absolute [&>button]:after:bottom-0.5 [&>button]:after:left-1/2 [&>button]:after:size-1 [&>button]:after:-translate-x-1/2 [&>button]:after:rounded-full [&>button]:after:bg-accent',
        }}
        classNames={CALENDAR}
      />
    </div>
  );
}

export interface RangeCalendarProps {
  draft: DateRange | undefined;
  month: Date;
  onMonth: (month: Date) => void;
  /** Days past the longest span the screen can read, which cannot be picked. */
  reach: { after: Date }[];
  onSelect: (day: Date) => void;
}

/** Two months, a range drafted across them. */
export function RangeCalendar({ draft, month, onMonth, reach, onSelect }: RangeCalendarProps) {
  return (
    <DayPicker
      mode="range"
      numberOfMonths={2}
      selected={draft}
      month={month}
      onMonthChange={onMonth}
      endMonth={new Date()}
      weekStartsOn={1}
      disabled={[{ after: new Date() }, ...reach]}
      onSelect={(_, day) => onSelect(day)}
      classNames={{
        ...CALENDAR,
        months: 'relative flex gap-6 max-sm:flex-col',
        range_middle:
          '[&>button]:rounded-none [&>button]:bg-accent/15! [&>button]:font-normal! [&>button]:text-foreground!',
      }}
    />
  );
}
