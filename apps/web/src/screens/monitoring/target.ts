/**
 * A target on the second row of a unit's line. A finger's reaches 13px up and 7 down, 44px in all:
 * the line's own height below its first row's top edge, so it never enters the line above or below.
 */
export const LINE_TARGET =
  'relative flex h-6 shrink-0 items-center rounded-md hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-top-3.25 pointer-coarse:after:-bottom-1.75';
