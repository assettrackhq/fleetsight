import type { ReactNode } from 'react';
import type { Icon } from '@/components/icons';
import { ago, at } from '@/format';
import { cn } from '@/lib/cn';

/**
 * One stop on a timeline: its share of the vertical rail runs the whole height of the item, so
 * items stacked without margins draw one unbroken line behind their marks. The first starts at
 * its mark's centre, 6px of padding plus half the 32px mark, so nothing pokes out above it.
 */
export const RAIL =
  'relative before:absolute before:inset-y-0 before:left-4 before:w-px before:bg-border first:before:top-[22px]';

/**
 * One thing that happened, the same in an event's activity and a story's: a small mark on the
 * rail, who did what, and when, with the exact time on hover.
 */
export function ActivityLine({
  at: when,
  icon: Icon,
  mark,
  danger = false,
  children,
}: {
  at: string;
  icon?: Icon;
  /** A coloured dot of its own, such as a status; the icon or a plain dot when absent. */
  mark?: ReactNode;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        RAIL,
        'last:before:bottom-1/2 flex items-center gap-3 py-1.5 text-label text-muted-foreground',
      )}
    >
      <span className="relative grid size-8 shrink-0 place-items-center">
        <span
          className={cn(
            'grid size-6 place-items-center rounded-full border border-border bg-card',
            danger && 'border-danger/40 text-danger',
          )}
        >
          {mark ??
            (Icon ? (
              <Icon className="size-3" aria-hidden />
            ) : (
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  danger ? 'bg-danger' : 'bg-muted-foreground/50',
                )}
              />
            ))}
        </span>
      </span>
      <span className={cn('min-w-0 flex-1 leading-5', danger && 'text-danger')}>
        {children}
        <span className="tabular-nums whitespace-nowrap" title={at(when)}>
          {' · '}
          {ago(when)}
        </span>
      </span>
    </li>
  );
}
