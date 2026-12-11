import { useEffect, useRef, useState } from 'react';

export const base =
  'h-control pointer-coarse:h-11 w-full rounded-md border border-input bg-card px-2.5 text-body outline-none transition-[color,background-color,border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground';

/** What a call site gets back: the shape a native change event had, so callers did not change. */
export type Change = { currentTarget: { value: string } };

/**
 * A popup opened from inside a native <dialog> has to render inside it: the dialog sits in the
 * browser's top layer, and anything portalled to <body> would land underneath it.
 */
export function useLayer() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useEffect(() => setLayer(anchor.current?.closest('dialog') ?? null), []);
  return { anchor, layer };
}

/** A value on a chip, its label before it: the date range, the units. */
export const CHIP =
  'inline-flex w-auto cursor-pointer items-center gap-2 text-left whitespace-nowrap';

export const POPUP = 'z-50 rounded-md border border-border bg-card shadow-pop';

export const CALENDAR = {
  root: 'text-body',
  months: 'relative',
  month_caption: 'flex h-8 items-center justify-center font-medium',
  nav: 'absolute inset-x-0 top-0 flex justify-between',
  // react-day-picker marks a stopped arrow with aria-disabled, not the disabled attribute.
  button_previous:
    'grid size-8 cursor-pointer place-items-center rounded-md hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent',
  button_next:
    'grid size-8 cursor-pointer place-items-center rounded-md hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent',
  chevron: 'size-4 fill-muted-foreground',
  month_grid: 'mt-1 border-collapse',
  weekday: 'size-8 text-caption font-normal text-muted-foreground',
  day: 'size-8 p-0 text-center',
  day_button:
    'size-8 cursor-pointer rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40',
  selected:
    '[&>button]:bg-accent [&>button]:font-medium [&>button]:text-accent-foreground [&>button]:hover:bg-accent',
  today: 'font-semibold text-accent',
  outside: 'text-muted-foreground',
  disabled:
    'text-muted-foreground [&>button]:cursor-not-allowed [&>button]:opacity-40 [&>button]:hover:bg-transparent',
  hidden: 'invisible',
};
