// The form that lays an answer out on the calendar itself: a month of days as cells.

import type { CSSProperties, ReactNode } from 'react';
import type { ReportResult } from '@/api';
import { DAY_MS } from '@/domain/time';
import { LOCALE } from '@/format';
import { cn } from '@/lib/cn';
import { chartValue, measureKey } from './rows';
import { type ChartStyle, hatchCss, INK, mix, useStyle } from './style';

/// Monday first, as ISO weeks and the report engine's own weeks start.
const WEEKDAYS = Array.from({ length: 7 }, (_, at) => {
  const when = new Date(Date.UTC(2024, 0, 1 + at));
  return {
    key: when.toISOString(),
    name: new Intl.DateTimeFormat(LOCALE, { weekday: 'narrow', timeZone: 'UTC' }).format(when),
  };
});

/// Where a day's mark sits in its cell: the whole cell, or a dot in the middle of it.
const DAY_SHAPE: Record<ChartStyle, string> = {
  plain: 'inset-0',
  gradient: 'inset-0',
  segments: 'top-1/2 left-1/2 aspect-square -translate-1/2 rounded-full',
  hatch: 'inset-0',
  neon: 'top-1/2 left-1/2 aspect-square -translate-1/2 rounded-full',
};

/// Past this share of the busiest day a hatched cell is drawn solid, so the peaks stand out.
const HATCH_SOLID = 0.75;

/** A day's mark at `share` of the busiest day. A dot grows with the day instead of darkening. */
function dayPaint(style: ChartStyle, share: number): CSSProperties {
  const strength = 6 + share * 94;
  if (style === 'segments' || style === 'neon')
    return {
      height: `${30 + share * 70}%`,
      background: mix(INK, 35 + share * 65),
      boxShadow: style === 'neon' ? `0 0 ${2 + share * 8}px ${mix(INK, 70)}` : undefined,
    };
  if (style === 'hatch')
    return share > HATCH_SOLID
      ? { background: INK }
      : {
          background: hatchCss(mix(INK, strength)),
          boxShadow: `inset 0 0 0 1px ${mix(INK, strength)}`,
        };
  if (style === 'gradient')
    return {
      background: `linear-gradient(to bottom, ${mix(INK, strength)}, ${mix(INK, strength * 0.65)})`,
    };
  return { background: INK, opacity: strength / 100 };
}

/** A day key as a UTC midnight: the cells only need where a day falls, never its time zone. */
const dayAt = (key: string) => Date.parse(`${key}T00:00:00Z`);

/**
 * The measure on a calendar, a week to a row: a weekday pattern (the quiet Sundays, the Monday
 * that broke) shows where a line of thirty points hides it. Needs an answer by day; anything else
 * is drawn the plain way.
 */
export function Calendar({
  result,
  field,
  plain,
}: {
  result: ReportResult;
  field?: string;
  plain: ReactNode;
}) {
  const style = useStyle();
  const measure = measureKey(result, field);
  const days = result.rows
    .map((row) => ({ key: String(row.day ?? ''), value: chartValue(row[measure ?? '']) }))
    .filter((one) => Number.isFinite(dayAt(one.key)));
  if (!measure || days.length === 0 || days.some((one) => one.value < 0)) return plain;
  const by = new Map(days.map((one) => [one.key, one.value]));
  const first = Math.min(...days.map((one) => dayAt(one.key)));
  const last = Math.max(...days.map((one) => dayAt(one.key)));
  /// The grid starts on the Monday on or before the first day, so every column is one weekday.
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY_MS;
  const weeks = Math.ceil((last - start + DAY_MS) / (7 * DAY_MS));
  const top = Math.max(...days.map((one) => one.value), 1);
  const column = result.columns.find((one) => one.key === measure);
  /// A dot under the date is small for a quiet day, so the date stays dark over it.
  const light = (share: number) => share > 0.55 && style !== 'segments' && style !== 'neon';

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5 overflow-auto">
      <div className="grid grid-cols-7 gap-1 text-caption">
        {WEEKDAYS.map((one) => (
          <span key={one.key} className="text-center text-muted-foreground">
            {one.name}
          </span>
        ))}
        {Array.from({ length: weeks * 7 }, (_, at) => {
          const when = start + at * DAY_MS;
          const key = new Date(when).toISOString().slice(0, 10);
          const value = by.get(key);
          const date = new Date(when).getUTCDate();
          if (value === undefined)
            return (
              <span
                key={key}
                className="flex h-6 items-center justify-center rounded-sm text-subtle tabular-nums"
              >
                {when < first || when > last ? '' : date}
              </span>
            );
          const share = value / top;
          return (
            <span
              key={key}
              className={cn(
                'relative flex h-6 items-center justify-center overflow-hidden tabular-nums',
                style === 'gradient' ? 'rounded-md' : 'rounded-sm',
                (style === 'plain' || style === 'gradient') && 'ring-1 ring-border/60',
              )}
              title={`${key} · ${value}`}
            >
              <span className={cn('absolute', DAY_SHAPE[style])} style={dayPaint(style, share)} />
              <span
                className={`relative ${light(share) ? 'text-primary-foreground' : 'text-foreground'}`}
              >
                {date}
              </span>
            </span>
          );
        })}
      </div>
      <p className="mt-auto flex items-center gap-1.5 text-caption text-muted-foreground">
        <span>0</span>
        <span
          className="h-2 w-16 rounded-sm"
          style={{
            background:
              'linear-gradient(to right, color-mix(in oklch, var(--ink, var(--chart-1)) 6%, transparent), var(--ink, var(--chart-1)))',
          }}
        />
        <span className="tabular-nums">{top}</span>
        <span className="truncate">{column?.label ?? measure}</span>
      </p>
    </div>
  );
}
