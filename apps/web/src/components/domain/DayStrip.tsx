// A unit's days in a row, the picked one marked, each with how much it holds of what the screen
// shows: messages, trips, events or media. Someone sees which day has anything before opening it.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type DayCounts, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { ChevronLeft, ChevronRight, Ellipsis } from '@/components/icons';
import { DateField } from '@/components/ui/field/date';
import { addDays } from '@/domain/period';
import { day as ymdOf } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export type DayMetric = 'messages' | 'trips' | 'events' | 'media';

const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

const STEP_PX = 40;

/** The last day shown so `ymd` sits in a strip of `size`, never past today. */
export function lastShown(ymd: string, size: number, today: string): string {
  return [addDays(ymd, Math.floor(size / 2)), today].sort()[0] ?? today;
}

export type StripState = { last: string; picked: string };
export type StripChange = { kind: 'page'; days: number } | { kind: 'pick'; ymd: string };

/** The window pages or slides, and follows a newly picked day only when it falls outside it. */
export function moveStrip(
  state: StripState,
  change: StripChange,
  size: number,
  today: string,
): StripState {
  if (change.kind === 'page') {
    return { ...state, last: [addDays(state.last, change.days), today].sort()[0] ?? today };
  }
  const first = addDays(state.last, -(size - 1));
  const last =
    change.ymd < first || change.ymd > state.last ? lastShown(change.ymd, size, today) : state.last;
  return { last, picked: change.ymd };
}

export type BrowsedMonth = { scope: string; month: string };

/** The marks' month follows the calendar's own, until the day or unit moves out from under it. */
export function shownMonthOf(browsed: BrowsedMonth | null, scope: string, ymd: string): string {
  return browsed?.scope === scope ? browsed.month : ymd.slice(0, 7);
}

export type Swipe = { pointer: number; x: number };

export function swipeStart(pointer: number, pointerType: string, x: number): Swipe | null {
  return pointerType === 'mouse' ? null : { pointer, x };
}

/** Days to slide for the swipe ending at `x`; a pointer that did not start the swipe moves nothing. */
export function swipeDays(swipe: Swipe | null, pointer: number, x: number): number | null {
  return swipe && swipe.pointer === pointer ? -Math.round((x - swipe.x) / STEP_PX) : null;
}

export function DayStrip({
  unitId,
  ymd,
  onYmd,
  metric,
  size = 7,
  arrows = true,
  dots = false,
  calendarFooter,
  className,
}: {
  unitId: string;
  ymd: string;
  onYmd: (next: string) => void;
  /** What the number under each day counts; none shows the days alone. */
  metric?: DayMetric;
  size?: number;
  /** Arrows paging a week; without them the row still slides on a sideways scroll or a swipe. */
  arrows?: boolean;
  /** A plain three-dot button for the calendar, as in the panes beside the map. */
  dots?: boolean;
  /** Settings shown under the calendar, in the same popup. */
  calendarFooter?: ReactNode;
  className?: string;
}) {
  const today = ymdOf(new Date());
  const [state, setState] = useState<StripState>(() => ({
    last: lastShown(ymd, size, today),
    picked: ymd,
  }));
  // A day picked off the calendar outside the strip brings the strip to it.
  const current =
    state.picked === ymd ? state : moveStrip(state, { kind: 'pick', ymd }, size, today);
  if (current !== state) setState(current);
  const end = current.last;
  const days = Array.from({ length: size }, (_, i) => addDays(end, i - (size - 1)));
  const { data } = useLoad<DayCounts>(
    metric ? `/vehicles/${unitId}/days?from=${days[0]}&to=${end}` : null,
    POLL_MS.slow,
  );
  const count = new Map((data?.days ?? []).map((d) => [d.day, metric ? d[metric] : 0]));

  // The calendar dots the days of the month it shows that hold anything.
  const [browsed, setBrowsed] = useState<BrowsedMonth | null>(null);
  const scope = `${unitId}|${ymd}`;
  const shownMonth = shownMonthOf(browsed, scope, ymd);
  if (browsed && browsed.scope !== scope) setBrowsed(null);
  const monthEnd = addDays(`${addDays(`${shownMonth}-28`, 4).slice(0, 7)}-01`, -1);
  const { data: inMonth } = useLoad<DayCounts>(
    metric && `${shownMonth}-01` <= today
      ? `/vehicles/${unitId}/days?from=${shownMonth}-01&to=${[monthEnd, today].sort()[0]}`
      : null,
    POLL_MS.slow,
  );
  const marked = new Set(
    (inMonth?.days ?? []).filter((d) => metric && d[metric] > 0).map((d) => d.day),
  );

  // A sideways scroll or a swipe moves the row a day at a time.
  const slide = (days: number) => {
    if (days === 0) return;
    setState((s) => moveStrip(s, { kind: 'page', days }, size, today));
  };
  const scrolled = useRef(0);
  const swipe = useRef<Swipe | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const latestSlide = useRef(slide);
  latestSlide.current = slide;
  // Any scroll over the row, up and down as well as sideways, moves it a day at a time. Attached
  // by hand: React's wheel listener is passive, so the pane under it would scroll as well.
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      scrolled.current += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const days = Math.trunc(scrolled.current / STEP_PX);
      scrolled.current -= days * STEP_PX;
      latestSlide.current(days);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const arrow =
    'grid w-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30';

  return (
    <div
      ref={row}
      className={cn('flex touch-pan-y items-stretch gap-1', className)}
      onPointerDown={(e) => {
        swipe.current = swipeStart(e.pointerId, e.pointerType, e.clientX);
      }}
      onPointerUp={(e) => {
        const days = swipeDays(swipe.current, e.pointerId, e.clientX);
        if (days === null) return;
        swipe.current = null;
        slide(days);
      }}
      onPointerCancel={(e) => {
        if (swipe.current?.pointer === e.pointerId) swipe.current = null;
      }}
      onLostPointerCapture={(e) => {
        if (swipe.current?.pointer === e.pointerId) swipe.current = null;
      }}
    >
      {arrows ? (
        <button
          type="button"
          aria-label={m.parts_tip_earlier_days()}
          className={arrow}
          onClick={() => setState((s) => moveStrip(s, { kind: 'page', days: -size }, size, today))}
        >
          <ChevronLeft className="size-4" />
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 gap-1">
        {days.map((d) => {
          const n = count.get(d);
          const at = new Date(`${d}T00:00:00`);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={d === ymd}
              title={dayMonth.format(at)}
              onClick={() => onYmd(d)}
              className={cn(
                'flex min-w-0 flex-1 flex-col items-center rounded-md px-0.5 py-1 text-caption leading-tight whitespace-nowrap transition-colors',
                d === ymd
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <span className="font-medium">
                {d === today
                  ? m.common_badge_today()
                  : metric
                    ? `${weekday.format(at)} ${at.getDate()}`
                    : weekday.format(at)}
              </span>
              {!metric ? (
                <span className={cn('tabular-nums', d !== ymd && 'text-foreground')}>
                  {dayMonth.format(at)}
                </span>
              ) : null}
              {metric ? (
                <span
                  className={cn(
                    'tabular-nums',
                    d !== ymd && n !== undefined && n > 0 && 'text-foreground',
                  )}
                >
                  {n === undefined ? '·' : n}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {arrows ? (
        <button
          type="button"
          aria-label={m.parts_tip_later_days()}
          disabled={end >= today}
          className={arrow}
          onClick={() => setState((s) => moveStrip(s, { kind: 'page', days: size }, size, today))}
        >
          <ChevronRight className="size-4" />
        </button>
      ) : null}
      <DateField
        iconOnly
        icon={
          dots || calendarFooter ? <Ellipsis className="size-4 text-muted-foreground" /> : undefined
        }
        aria-label={calendarFooter ? m.parts_tip_day_and_show() : m.parts_tip_pick_day()}
        value={ymd}
        max={today}
        marked={marked}
        footer={calendarFooter}
        onMonth={(shown) => setBrowsed({ scope, month: ymdOf(shown).slice(0, 7) })}
        onChange={(e) => {
          setBrowsed(null);
          onYmd(e.currentTarget.value);
        }}
        className={cn(
          'w-8 justify-center px-0',
          (dots || calendarFooter) &&
            'border-transparent bg-transparent shadow-none hover:bg-muted',
        )}
      />
    </div>
  );
}
