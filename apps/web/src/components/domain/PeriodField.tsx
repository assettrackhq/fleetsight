import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useEffect, useId, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { Check, ChevronDown, CirclePlus, CircleX } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { LazyRangeCalendar, preloadCalendar } from '@/components/ui/field/calendar-lazy';
import { base, CHIP, POPUP, useLayer } from '@/components/ui/field/shared';
import { Input } from '@/components/ui/field/text';
import { formatDay, parseTyped, typedDay } from '@/components/ui/field/typed';
import { ofDay, type Period } from '@/domain/period';
import { DAY_MS } from '@/domain/time';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

const ROW =
  'flex items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-body hover:bg-muted';
const PICKED = 'bg-muted font-medium';

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/** A span of days as briefly as it reads: "2 Dec", "25 Nov – 2 Dec". */
export function periodText(period: Period): string {
  if (!period.from && !period.to) return m.kit_text_all_time();
  const a = new Date(period.from);
  const b = new Date(period.to);
  return formatDay(a) === formatDay(b)
    ? dayMonth.format(a)
    : `${dayMonth.format(a)} – ${dayMonth.format(b)}`;
}

const rangeOf = (period: Period): DateRange | undefined =>
  period.from
    ? { from: new Date(period.from), to: period.to ? new Date(period.to) : undefined }
    : undefined;

/**
 * A click on the calendar: with no range or a whole one it starts a new range, a day before the
 * start moves the start, and any other day ends it. The library's own rule moves whichever end is
 * nearer instead, so a range across two months could not be picked from scratch.
 */
export function nextRange(draft: DateRange | undefined, day: Date): DateRange {
  if (!draft?.from || draft.to || day < draft.from) return { from: day, to: undefined };
  return { from: draft.from, to: day };
}
/**
 * The calendar's first month: the start's, so the two months show it and the one after. A range
 * ending this month (or none) shows last month and this one instead, never a month to come.
 */
export function firstMonth(range: DateRange | undefined, today = new Date()): Date {
  const end = range?.to ?? range?.from;
  const now =
    end && end.getFullYear() === today.getFullYear() && end.getMonth() === today.getMonth();
  return range?.from && !now
    ? new Date(range.from.getFullYear(), range.from.getMonth())
    : new Date(today.getFullYear(), today.getMonth() - 1);
}

/** The last local day a range starting on `from` may reach, counted in calendar days. */
export function reachEnd(from: Date, mostDays: number): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + mostDays - 1);
}

/** One end of the range as typed text; only a whole valid day reaches `onDay`, and blur restores. */
function DayInput({
  label,
  day,
  onDay,
}: {
  label: string;
  day: Date | undefined;
  onDay: (day: Date) => void;
}) {
  const shown = day ? typedDay(day) : '';
  const [text, setText] = useState(shown);
  const id = useId();
  useEffect(() => setText(shown), [shown]);
  return (
    <span className="flex items-center gap-2">
      <label htmlFor={id} className="text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        value={text}
        className="tabular-nums w-32"
        onChange={(e) => {
          setText(e.currentTarget.value);
          const typed = parseTyped(e.currentTarget.value);
          if (typed) onDay(typed);
        }}
        onBlur={() => setText(shown)}
      />
    </span>
  );
}

/**
 * A span of days on one chip, its label before the value: the named spans in a column, two months
 * to pick any other, and Apply, so picking the first day of a range does not reload the screen
 * under the popup.
 */
export function PeriodField<K extends string>({
  value,
  presetKey,
  presets,
  onChange,
  mostDays,
  label = m.kit_field_date_range(),
  off = false,
  onClear,
  custom,
  className,
}: {
  value: Period;
  presetKey: K | null;
  /** The named spans, each with what it means today. */
  presets: { key: K; label: string; period: Period | null }[];
  onChange: (key: K | null, period: Period) => void;
  /** The longest span the screen can read. */
  mostDays?: number;
  label?: string;
  /** Nothing picked yet: a dashed chip with the label alone. */
  off?: boolean;
  /** A button on the chip that turns it off. */
  onClear?: () => void;
  /** The calendar waits behind a last row of this name, opened while the value is one of its own. */
  custom?: string;
  className?: string;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(rangeOf(value));
  const [month, setMonth] = useState(firstMonth(draft));
  const [unfolded, setUnfolded] = useState(false);
  const named = presets.find((p) => p.key === presetKey);
  const calendar = !custom || unfolded;
  const toggle = (next: boolean) => {
    if (next) {
      setDraft(rangeOf(value));
      setMonth(firstMonth(rangeOf(value)));
      setUnfolded(!off && !named);
    }
    setOpen(next);
  };
  /** While an end is awaited, the days past the longest span cannot be picked. */
  const reach =
    mostDays && draft?.from && !draft.to ? [{ after: reachEnd(draft.from, mostDays) }] : [];
  /**
   * A typed end: kept in order (swapped if it passes the other end), never future, never too long.
   * Days compare as days: a range ending today holds today's last millisecond, still to come.
   */
  const type = (day: Date, other: Date | undefined) => {
    const [from, to] = other && day > other ? [other, day] : [day, other ?? day];
    const nights = Math.round((to.getTime() - from.getTime()) / DAY_MS);
    if (formatDay(to) > formatDay(new Date()) || (mostDays && nights >= mostDays)) return;
    setDraft({ from, to });
    setMonth(firstMonth({ from, to }));
  };
  const apply = () => {
    if (!draft?.from) return;
    const a = formatDay(draft.from);
    const b = formatDay(draft.to ?? draft.from);
    onChange(null, { from: ofDay(a).from, to: ofDay(b).to });
    setOpen(false);
  };
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={toggle}>
      {off ? (
        <PopoverPrimitive.Trigger
          onPointerEnter={preloadCalendar}
          onFocus={preloadCalendar}
          className={cn(base, CHIP, 'text-muted-foreground hover:text-foreground')}
        >
          <CirclePlus className="size-3.5 shrink-0" />
          {label}
          <ChevronDown className="size-3.5 shrink-0" />
        </PopoverPrimitive.Trigger>
      ) : (
        <span className={cn(base, CHIP, 'gap-0 p-0', className)}>
          {onClear ? (
            <button
              type="button"
              aria-label={m.kit_tip_turn_off({ label })}
              title={m.kit_tip_turn_off({ label })}
              onClick={onClear}
              className="grid h-full cursor-pointer place-items-center rounded-l-md pl-2.5 text-muted-foreground hover:text-foreground"
            >
              <CircleX className="size-3.5" />
            </button>
          ) : null}
          <PopoverPrimitive.Trigger
            onPointerEnter={preloadCalendar}
            onFocus={preloadCalendar}
            className="inline-flex h-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5"
          >
            <span className="text-muted-foreground">{label}</span>
            <span aria-hidden className="h-4 w-px bg-border" />
            <span className="truncate font-medium">{named ? named.label : periodText(value)}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </PopoverPrimitive.Trigger>
        </span>
      )}
      <PopoverPrimitive.Portal container={layer}>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            POPUP,
            'flex min-w-[var(--radix-popper-anchor-width)] gap-3 p-3 max-sm:flex-col',
          )}
        >
          <div className="flex min-w-32 flex-col gap-0.5 max-sm:flex-row max-sm:flex-wrap">
            {presets.map((p) => (
              <button
                type="button"
                key={p.key}
                onClick={() => {
                  onChange(p.key, p.period ?? value);
                  setOpen(false);
                }}
                className={cn(ROW, presetKey === p.key && !(custom && calendar) && PICKED)}
              >
                {p.label}
                {presetKey === p.key && !(custom && calendar) ? (
                  <Check className="size-3.5" />
                ) : null}
              </button>
            ))}
            {custom ? (
              <button
                type="button"
                onClick={() => setUnfolded(true)}
                className={cn(ROW, calendar && PICKED)}
              >
                {custom}
                {calendar ? <Check className="size-3.5" /> : null}
              </button>
            ) : null}
          </div>
          {calendar ? (
            <div className="flex flex-col gap-2 text-body">
              <div className="flex flex-wrap items-center gap-4">
                <DayInput
                  label={m.common_term_start()}
                  day={draft?.from}
                  onDay={(day) => type(day, draft?.to ?? draft?.from)}
                />
                <DayInput
                  label={m.common_term_end()}
                  day={draft?.to ?? draft?.from}
                  onDay={(day) => type(day, draft?.from)}
                />
              </div>
              <LazyRangeCalendar
                draft={draft}
                month={month}
                onMonth={setMonth}
                reach={reach}
                onSelect={(day) => setDraft(nextRange(draft, day))}
              />
              <div className="flex justify-end gap-2">
                <Button onClick={() => setDraft(undefined)} disabled={!draft?.from}>
                  {m.common_button_clear()}
                </Button>
                <Button variant="accent" onClick={apply} disabled={!draft?.from}>
                  {m.kit_button_apply()}
                </Button>
              </div>
            </div>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
