import * as PopoverPrimitive from '@radix-ui/react-popover';
import { type ReactNode, useState } from 'react';
import { CalendarDays } from '@/components/icons';
import { date } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { LazyDayCalendar, preloadCalendar } from './calendar-lazy.js';
import { Select } from './select.js';
import { base, type Change, POPUP, useLayer } from './shared.js';
import { formatDay } from './typed.js';

/** "2026-12-02" as that calendar day here, not as midnight UTC (which is the day before in the west). */
function parseDay(day: string | undefined): Date | undefined {
  if (!day) return undefined;
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  const at = new Date(y, m - 1, d);
  return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d ? at : undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A day, picked on our calendar. Value in and out is "YYYY-MM-DD", like the native date input it
 * replaces. `clearable` is for filters, where no day means no limit.
 */
export function DateField({
  value,
  onChange,
  min,
  max,
  disabled,
  clearable,
  placeholder = m.kit_field_any_day(),
  className,
  iconOnly = false,
  icon,
  marked,
  onMonth,
  footer,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (event: Change) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  clearable?: boolean;
  placeholder?: string;
  className?: string;
  /** Just the calendar icon: for a strip of days that already says which day is picked. */
  iconOnly?: boolean;
  /** The trigger's icon in place of the calendar, for a button that opens more than a calendar. */
  icon?: ReactNode;
  /** Days that hold something, "YYYY-MM-DD", dotted on the calendar. */
  marked?: Set<string>;
  /** Said when the calendar opens on a month or turns to another, so its marks can be fetched. */
  onMonth?: (month: Date) => void;
  /** Under the calendar in the same popup: settings that belong with picking the day. */
  footer?: ReactNode;
  'aria-label'?: string;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  const picked = parseDay(value);
  const from = parseDay(min);
  const to = parseDay(max);
  const pick = (day: string) => {
    onChange({ currentTarget: { value: day } });
    setOpen(false);
  };
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        disabled={disabled}
        aria-label={ariaLabel}
        onPointerEnter={preloadCalendar}
        onFocus={preloadCalendar}
        className={cn(
          base,
          'inline-flex cursor-pointer items-center gap-2 text-left whitespace-nowrap',
          !picked && 'text-muted-foreground',
          className,
        )}
      >
        {icon ?? <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />}
        {iconOnly ? null : <span className="truncate">{picked ? date(picked) : placeholder}</span>}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={layer}>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          className={cn(POPUP, 'min-w-[var(--radix-popper-anchor-width)] p-2')}
        >
          <LazyDayCalendar
            picked={picked}
            from={from}
            to={to}
            marked={marked}
            onPick={(day) => pick(formatDay(day))}
            onMonth={onMonth}
          />
          {footer}
          {clearable && picked ? (
            <button
              type="button"
              onClick={() => pick('')}
              className="mt-1 w-full rounded-md py-1.5 text-label text-muted-foreground hover:bg-muted"
            >
              {m.common_button_clear()}
            </button>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => pad(h));
const STEPS = Array.from({ length: 12 }, (_, i) => pad(i * 5));

/**
 * A time of day as two of our dropdowns, hour and minute, "HH:MM" in and out. Minutes go in fives,
 * plus whatever minute the value already holds, so a time set from elsewhere is never lost.
 */
export function TimeField({
  value,
  onChange,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (event: Change) => void;
  'aria-label'?: string;
}) {
  const [h = '00', mm = '00'] = value.split(':');
  const minutes = STEPS.includes(mm) ? STEPS : [...STEPS, mm].sort();
  const emit = (hour: string, minute: string) =>
    onChange({ currentTarget: { value: `${hour}:${minute}` } });
  return (
    <fieldset className="m-0 flex min-w-0 items-center gap-1 border-0 p-0" aria-label={ariaLabel}>
      <Select
        value={h}
        aria-label={m.kit_field_hour()}
        onChange={(e) => emit(e.currentTarget.value, mm)}
      >
        {HOURS.map((hour) => (
          <option key={hour} value={hour}>
            {hour}
          </option>
        ))}
      </Select>
      <span className="text-muted-foreground">:</span>
      <Select
        value={mm}
        aria-label={m.kit_field_minute()}
        onChange={(e) => emit(h, e.currentTarget.value)}
      >
        {minutes.map((minute) => (
          <option key={minute} value={minute}>
            {minute}
          </option>
        ))}
      </Select>
    </fieldset>
  );
}
