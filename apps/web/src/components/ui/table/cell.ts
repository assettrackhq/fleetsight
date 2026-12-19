import type { ReactNode } from 'react';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right';
  /** Drop the column below this breakpoint — a phone shows what identifies the row, not everything. */
  hide?: 'sm' | 'md' | 'lg';
  /** Its name in the column chooser, where the header is not plain text. */
  label?: string;
  /** The chooser's section it sits under: what the row is, a sensor, a raw parameter. */
  group?: string;
  /** Always shown; the chooser does not offer it. */
  fixed?: boolean;
  /** What the column sorts by; without it the header is not a sort button. Empty values go last. */
  sort?: (row: T) => string | number | null;
}

export const HIDE: Record<NonNullable<Column<unknown>['hide']>, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
};

/** A flat row's divider stops at the text edges, while its tint reaches past them. */
export { flatLine } from '../flat';
