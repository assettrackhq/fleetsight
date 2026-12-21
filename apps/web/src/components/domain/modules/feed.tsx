import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { EventRow, People, Unit } from '@/api';
import { DayStrip } from '@/components/domain/DayStrip';
import {
  Camera,
  FinishFlag,
  ParkSign,
  Reel,
  Route,
  StartFlag,
  TriangleExclamationPoint,
} from '@/components/icons';
import { ScrollArea } from '@/components/ui/scroll';
import { addDays, type When } from '@/domain/period';
import { DAY_MS, todayYmd } from '@/domain/time';
import { clock, coords, spotOf } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** Where an event happened and who has it: the address, or the spot when none is known. */
export function eventLine(e: EventRow['event'], people: People | null): string | null {
  const spot = spotOf(e.position);
  const where = e.address ?? (spot ? coords(spot.lat, spot.lon) : null);
  const who = people?.users.find((u) => u.id === e.assigneeId)?.name ?? null;
  return [where, who].filter(Boolean).join(' · ') || null;
}

export { PURPOSE_NAME as PURPOSE } from '@/components/domain/event/purpose';

/** What a unit's timeline can show; driver changes and fuel fills join here once recorded. */
export type Kind = 'trip' | 'event';
export const KINDS: { key: Kind; label: string; dot: string }[] = [
  { key: 'trip', label: m.common_term_trips(), dot: 'bg-chart-1' },
  { key: 'event', label: m.common_term_tasks(), dot: 'bg-warning' },
];
export const KINDS_KEY = 'fs.timeline.kinds';

const BEAT_ICON = {
  trip: { icon: Route, tone: 'text-chart-1' },
  event: { icon: TriangleExclamationPoint, tone: 'text-warning' },
  clip: { icon: Reel, tone: 'text-muted-foreground' },
  photo: { icon: Camera, tone: 'text-muted-foreground' },
  stop: { icon: ParkSign, tone: '' },
  // A trip down a newest-first list: where it stopped on top, where it began at the bottom.
  arrived: { icon: FinishFlag, tone: 'text-foreground' },
  departed: { icon: StartFlag, tone: 'text-success [--pole:var(--color-foreground)]' },
} as const;

/**
 * The piece of a trip's or a parking stop's rail a row draws, down the mark column (px-4 + w-11 +
 * gap-2 puts its centre at 4.75rem): from under the top row's mark, or from the middle of a top
 * row with no mark of its own, through the rows inside, and into the bottom row's mark.
 */
export type Rail = 'open' | 'head' | 'through' | 'close';
const RAIL: Record<Rail, string> = {
  open: 'before:top-[1.375rem] before:bottom-0',
  head: 'before:top-[0.8125rem] before:bottom-0',
  through: 'before:inset-y-0',
  close: 'before:top-0 before:h-[0.3125rem]',
};

/** One moment of a unit's day: a trip, the stop after it, or an event, on one line down the day. */
export function Beat({
  at: when,
  dot,
  title,
  line,
  aside,
  active = false,
  nested = false,
  rail,
  onClick,
}: {
  at: string;
  dot: keyof typeof BEAT_ICON;
  title: ReactNode;
  line?: string | null;
  aside?: ReactNode;
  active?: boolean;
  /** Happened inside a trip or stop: its mark steps right, off the rail, which runs through its row. */
  nested?: boolean;
  /** This row is a part of a trip or stop block, which draws the divider; the row draws its rail. */
  rail?: Rail;
  onClick?: () => void;
}) {
  const Icon = BEAT_ICON[dot].icon;
  const body = (
    <>
      <span className="tabular-nums w-11 shrink-0 pt-px text-label text-muted-foreground">
        {clock(when)}
      </span>
      {nested ? <span className="w-4 shrink-0" /> : null}
      <span className={cn('flex w-4 shrink-0 justify-center pt-px', BEAT_ICON[dot].tone)}>
        <Icon className={nested ? 'size-3.5' : 'size-4'} />
      </span>
      <span className="min-w-0 flex-1">
        {/* Narrow, the aside drops under the title rather than squeezing it to nothing. */}
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="tabular-nums basis-full truncate font-medium">{title}</span>
          {aside ? (
            <span className="max-w-full shrink-0 text-label text-muted-foreground">{aside}</span>
          ) : null}
        </span>
        {line ? (
          <span className="block truncate text-label text-muted-foreground">{line}</span>
        ) : null}
      </span>
    </>
  );
  const row = cn(
    'relative flex w-full items-start gap-2 px-4 py-1 text-left text-body',
    rail &&
      cn(
        'before:absolute before:left-[4.75rem] before:w-px before:bg-muted-foreground/40',
        active && 'before:bg-accent/50',
        RAIL[rail],
      ),
  );
  return (
    <li className={cn('group', !rail && 'border-b border-border/60 last:border-b-0')}>
      {onClick ? (
        <button
          type="button"
          aria-pressed={active}
          onClick={onClick}
          className={cn(row, 'cursor-pointer hover:bg-muted', active && 'bg-accent/10')}
        >
          {body}
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

/** How far back the timeline keeps loading as someone scrolls down. */
export const TIMELINE_DAYS = 60;

/** One more scroll step of days, stopping at the timeline's reach. */
export function nextTimelineCount(count: number): number {
  return Math.min(count + 3, TIMELINE_DAYS);
}

/**
 * A unit's days in one list, newest on top: scrolling down loads the days before, and the strip
 * above marks whichever day is on screen. A day picked on the strip or the calendar is scrolled to.
 * Each day is drawn by `day`, which registers its element so the strip can find it.
 */
export function DayFeed({
  unit,
  when,
  calendarFooter,
  day,
  empty,
}: {
  unit: Unit;
  when: When;
  /** Settings under the calendar, such as what the list shows. */
  calendarFooter?: ReactNode;
  day: (ymd: string, register: (el: HTMLElement | null) => void) => ReactNode;
  /** Shown instead of the days when the caller knows its whole reach holds nothing. */
  empty?: ReactNode;
}) {
  // The list always begins today; a day further back is loaded down to and scrolled to.
  const start = todayYmd();
  const back = (d: string) => Math.round((Date.parse(start) - Date.parse(d)) / DAY_MS);
  const [count, setCount] = useState(() => Math.max(3, back(when.ymd) + 2));
  const [visible, setVisible] = useState(when.ymd);
  const days = Array.from({ length: count }, (_, i) => addDays(start, -i));
  const sections = useRef(new Map<string, HTMLElement>());
  const more = useRef<HTMLDivElement>(null);
  const goTo = useRef<string | null>(when.ymd === start ? null : when.ymd);
  const list = useRef<HTMLDivElement>(null);

  // The end in sight loads three days more, observed anew on every count because an end still in
  // sight raises no second notice, and when empty clears because the sentinel is then a new node.
  // biome-ignore lint/correctness/useExhaustiveDependencies: count and empty are re-observe triggers
  useEffect(() => {
    const el = more.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) setCount(nextTimelineCount);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [count, empty]);

  // The day being read is the first one with anything that still shows under the strip.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the sections change with the count
  useEffect(() => {
    const scroller = list.current;
    if (!scroller) return;
    const onScroll = () => {
      const top = scroller.getBoundingClientRect().top + 4;
      for (let i = 0; i < count; i++) {
        const d = addDays(start, -i);
        const el = sections.current.get(d);
        if (el && el.offsetHeight > 0 && el.getBoundingClientRect().bottom > top) {
          setVisible(d);
          return;
        }
      }
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [count]);

  // The other panes follow the day being read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the day read is the trigger
  useEffect(() => {
    if (visible !== when.ymd) when.setYmd(visible);
  }, [visible]);

  // A day the address names from outside the feed is loaded and scrolled to.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when.ymd is the external trigger
  useEffect(() => {
    if (when.ymd === visible) return;
    setVisible(when.ymd);
    setCount((c) => Math.max(c, back(when.ymd) + 2));
    goTo.current = when.ymd;
  }, [when.ymd]);

  useEffect(() => {
    const target = goTo.current;
    if (!target) return;
    const el = sections.current.get(target);
    if (!el) return;
    el.scrollIntoView({ block: 'start' });
    goTo.current = null;
  });

  function jump(d: string) {
    const el = sections.current.get(d);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else {
      setCount((c) => Math.max(c, back(d) + 2));
      goTo.current = d;
    }
    setVisible(d);
  }

  return (
    <>
      <div className="shrink-0 border-b border-border px-4 py-1.5">
        <DayStrip
          unitId={unit.id}
          ymd={visible}
          onYmd={jump}
          size={when.strip ?? 4}
          arrows={false}
          dots
          calendarFooter={calendarFooter}
        />
      </div>
      <ScrollArea ref={list} className="flex-1">
        {empty ??
          days.map((d) =>
            day(d, (el) => {
              if (el) sections.current.set(d, el);
              else sections.current.delete(d);
            }),
          )}
        {!empty && count < TIMELINE_DAYS ? <div ref={more} className="h-8" /> : null}
      </ScrollArea>
    </>
  );
}
