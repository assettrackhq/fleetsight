// A widget on a grid: its title on the header row, the content under it. Dashboards and a unit's
// General tab lay widgets out the same way, and edit them the same way: grip, edges, a click to
// pick one.

import { GRID_COLUMNS } from '@routly/contract/plain';
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { GripVertical } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';

/** Enter and Space pick the card once, without scrolling the page. */
export function keyPicks(
  e: { key: string; repeat: boolean; preventDefault: () => void },
  pick?: () => void,
) {
  if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  pick?.();
}

export function WidgetFrame({
  title,
  editing = false,
  selected = false,
  onSelect,
  flush = false,
  className,
  style,
  head,
  edges,
  children,
}: {
  title: ReactNode;
  editing?: boolean;
  selected?: boolean;
  /** Editing, a click anywhere on the card, or Enter on it, picks it for the side panel. */
  onSelect?: () => void;
  /** A body of rows or a map runs to the card's edges instead of sitting in its padding. */
  flush?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Handlers for the header row, such as the ones that let it carry the card. */
  head?: HTMLAttributes<HTMLDivElement>;
  /** Handles laid over the card's edges, such as the ones that resize it. */
  edges?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      style={style}
      // Editing, the whole card is the button that picks it; its header carries it when dragged.
      {...(editing
        ? {
            role: 'button',
            tabIndex: 0,
            'aria-pressed': selected,
            onClick: onSelect,
            onKeyDown: (e) => {
              if (e.target === e.currentTarget) keyPicks(e, onSelect);
            },
          }
        : {})}
      className={cn('relative min-w-0', editing && 'cursor-pointer', className)}
    >
      <Card
        className={cn(
          'flex h-full flex-col overflow-hidden',
          selected && 'border-accent/60 ring-2 ring-accent/15',
          editing && !selected && 'hover:ring-1 hover:ring-border',
        )}
      >
        <div {...head}>
          <div
            className={cn(
              'flex h-row w-full shrink-0 items-center gap-2 px-3 text-body',
              !flush && 'mb-1',
            )}
          >
            {editing ? (
              <GripVertical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            ) : null}
            <span
              className="min-w-0 truncate font-medium"
              title={typeof title === 'string' ? title : undefined}
            >
              {title}
            </span>
          </div>
        </div>
        {/* Editing, the body is a picture of itself: a click picks the card, not what is in it. */}
        <div
          inert={editing}
          className={cn('min-h-0 flex-1', !flush && 'px-3 pb-3', editing && 'pointer-events-none')}
        >
          {children}
        </div>
      </Card>
      {editing ? edges : null}
    </div>
  );
}

/** The empty grid behind the cards while editing: where a card can go, the way Twenty shows it. */
export function GridCells({
  rows,
  rowHeight,
  columns = GRID_COLUMNS,
}: {
  rows: number;
  rowHeight: number;
  columns?: number;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 grid gap-3"
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridAutoRows: `${rowHeight}px`,
      }}
    >
      {Array.from({ length: rows * columns }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the cells are only positions
        <div key={i} className="rounded-lg border border-dashed border-border" />
      ))}
    </div>
  );
}
