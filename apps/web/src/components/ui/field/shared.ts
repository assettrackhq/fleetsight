import { createContext, useContext } from 'react';

// The soft fill that fields, outline buttons, segmented tracks, search boxes and the composer wear:
// a tint of the text colour, so it reads on the card, on the grey sheet and in either theme.
export const FILL = 'bg-foreground/[0.05] hover:bg-foreground/[0.08]';
export const FILL_DISABLED = 'disabled:bg-foreground/[0.05] disabled:hover:bg-foreground/[0.05]';

export const base = `h-control pointer-coarse:h-11 w-full rounded-md ${FILL} ${FILL_DISABLED} px-2.5 text-body outline-none transition-[color,background-color,box-shadow] duration-150 placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-muted-foreground`;

/** What a call site gets back: the shape a native change event had. */
export type Change = { currentTarget: { value: string } };

/**
 * A popup opened from inside a native <dialog> has to render inside it: the dialog sits in the
 * browser's top layer and makes the page behind it inert, so anything portalled to <body> would land
 * underneath it, out of reach. Every dialog provides itself here and every popup portals into it.
 */
export const Layer = createContext<HTMLElement | null>(null);

export const useLayer = () => useContext(Layer);

/** A value on a chip, its label before it: the date range, the units. */
export const CHIP =
  'inline-flex w-auto cursor-pointer items-center gap-2 text-left whitespace-nowrap';

/** Past this many options a menu opens with a search box. */
export const SEARCH_FROM = 8;

export const POPUP = 'z-50 rounded-md border border-border bg-card shadow-pop';

/** The height a popup may grow to: the room Radix measured on the side it opened, so a long menu scrolls instead of leaving the screen. */
export const POPUP_HEIGHT = 'max-h-[var(--radix-popover-content-available-height)]';

export const CALENDAR = {
  root: 'text-body',
  months: 'relative',
  month_caption: 'flex h-control items-center justify-center font-medium',
  nav: 'absolute inset-x-0 top-0 flex justify-between',
  // react-day-picker marks a stopped arrow with aria-disabled, not the disabled attribute.
  button_previous:
    'grid size-control cursor-pointer place-items-center rounded-md hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent',
  button_next:
    'grid size-control cursor-pointer place-items-center rounded-md hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent',
  chevron: 'size-4 fill-muted-foreground',
  month_grid: 'mt-1 w-full border-collapse',
  weekday: 'size-control text-caption font-normal text-muted-foreground',
  day: 'size-control p-0 text-center',
  day_button:
    'size-control cursor-pointer rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40',
  selected:
    '[&>button]:bg-accent [&>button]:font-medium [&>button]:text-accent-foreground [&>button]:hover:bg-accent',
  today: 'font-semibold text-accent',
  outside: 'text-muted-foreground',
  disabled:
    'text-muted-foreground [&>button]:cursor-not-allowed [&>button]:opacity-40 [&>button]:hover:bg-transparent',
  hidden: 'invisible',
};
