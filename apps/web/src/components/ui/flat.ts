// Inside a flat settings host a row or table cell sits on the content edge while its tint reaches
// 12px past on both sides, with rounded corners; its divider stays between the content edges.

import { cn } from '@/lib/cn';

/** The negative margin that lets a table's tint reach past the content on both sides. */
export const FLAT_BLEED = '-mx-3';

/** A single row's full-bleed width, reaching past the content on both sides. */
export const FLAT_ROW_BLEED = '-mx-3 w-[calc(100%+1.5rem)]';

/** The inset that puts content back on the host's edges after the bleed. */
export const FLAT_INSET = 'px-3';

/** A row's divider between the content edges; cells use `first`/`last` to stop at the outer text. */
export const flatLine = (first: boolean, last: boolean) =>
  cn(
    'relative after:absolute after:bottom-0 after:h-px after:bg-border/60',
    first ? 'after:left-3' : 'after:left-0',
    last ? 'after:right-3' : 'after:right-0',
  );
