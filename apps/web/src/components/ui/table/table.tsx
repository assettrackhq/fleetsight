// One table for every list in the app: columns are data, not markup.
// Handles loading, empty, row click, optional selection and a footer count in a single place.

import { Fragment, type ReactNode, useContext, useMemo } from 'react';
import { ArrowDown, ArrowUp, ChevronRight } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { cn } from '@/lib/cn';
import { useStepKeys } from '@/lib/keys';
import { m } from '@/paraglide/messages.js';
import { Skeleton } from '../feedback';
import { FLAT_BLEED } from '../flat';
import { type Column, flatLine, HIDE } from './cell';
import { LoadingRows } from './loading';
import { useTableOrder } from './order';
import type { Order } from './sort';

export type { Column } from './cell';
export { compare, type Order, sortRows } from './sort';

export function DataTable<T extends { id: string }>({
  rows,
  columns,
  loading,
  empty,
  onRowClick,
  selected,
  onSelect,
  rowsPerSkeleton = 8,
  active,
  rowClassName,
  chooser,
  groupOf,
  sortKey,
  order: held,
  onOrder,
  pinLast,
  height,
  onRowHover,
  after,
}: {
  rows: T[] | undefined;
  columns: Column<T>[];
  loading?: boolean;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  selected?: Set<string>;
  onSelect?: (ids: Set<string>) => void;
  rowsPerSkeleton?: number;
  /** The row open beside the table. */
  active?: string | null;
  rowClassName?: (row: T) => string | false | undefined;
  /** The column chooser, at the right end of the header row. */
  chooser?: ReactNode;
  /** Rows in order fall under a heading row each time this changes, such as their month. */
  groupOf?: (row: T) => string;
  /** Keeps the chosen sort in this browser under this key. */
  sortKey?: string;
  /** The sort, held by the caller: with `onOrder` a header click asks rather than sorts. */
  order?: Order;
  onOrder?: (order: Order) => void;
  /** The last row stays last whatever the sort, such as a totals row. */
  pinLast?: boolean;
  /** Caps the table at this height (a class); it scrolls inside and the header stays. */
  height?: string;
  /** The row under the pointer, and null once it leaves the rows, for a chart that follows it. */
  onRowHover?: (row: T | null) => void;
  /** Under the rows, inside the scroll, such as a LoadMore for a long list. */
  after?: ReactNode;
}) {
  const { order, sortBy, view, cycle } = useTableOrder({
    rows,
    columns,
    sortKey,
    pinLast,
    held,
    onOrder,
  });
  // Headings over rows in another order would lie, so a sort drops them.
  const groupBy = sortBy ? undefined : groupOf;
  const head = height && 'sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--color-border)]';
  const flat = useContext(FlatHost);
  const selectable = !!(onSelect && selected);
  // Inside a flat settings host a row that opens a panel says so with a chevron at the end.
  const chevron = !!(flat && onRowClick);
  const span = columns.length + (selectable ? 1 : 0) + (chevron ? 1 : 0) + (chooser ? 1 : 0);
  // Every row is the header's height, h-row: a cell's own control (h-control) fits inside the padding.
  const pad = cn(
    'px-2 py-0.5 whitespace-nowrap',
    flat ? 'first:pl-3 last:pr-3' : 'first:pl-4 last:pr-4',
  );
  const rounded = flat && 'transition-colors first:rounded-l-lg last:rounded-r-lg';
  const toggle = (id: string) => {
    if (!onSelect || !selected) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelect(next);
  };
  const allSelected = !!rows?.length && !!selected && rows.every((r) => selected.has(r.id));
  const ids = useMemo(() => (view ?? []).map((r) => r.id), [view]);
  useStepKeys(ids, onRowClick ? active : null, (id) => {
    const row = view?.find((r) => r.id === id);
    if (row) onRowClick?.(row);
  });

  if (!loading && !rows?.length) return <>{empty}</>;

  return (
    <div
      className={cn('overflow-x-auto', flat && FLAT_BLEED, height && cn('overflow-y-auto', height))}
    >
      <table
        className={cn(
          'w-full tabular-nums text-label',
          flat ? 'border-separate border-spacing-0' : 'border-collapse',
        )}
      >
        <thead>
          {/* A sticky header draws its rule as a shadow, since a collapsed border scrolls away; both would double it. */}
          <tr
            className={cn(
              'h-row text-left text-label',
              flat ? 'text-muted-foreground' : 'bg-muted text-foreground [&>th]:bg-muted',
              !flat && !height && 'border-b border-border',
            )}
          >
            {selectable ? (
              <th
                className={cn(
                  'hidden w-9 py-0.5 sm:table-cell',
                  flat ? 'pl-3' : 'pl-4',
                  head,
                  flat && flatLine(true, false),
                )}
              >
                <input
                  type="checkbox"
                  aria-label={m.kit_tip_select_all_rows()}
                  className="size-3.5 accent-[var(--accent)]"
                  checked={allSelected}
                  onChange={() => {
                    if (!rows?.length) return;
                    const next = new Set(selected);
                    for (const r of rows) {
                      if (allSelected) next.delete(r.id);
                      else next.add(r.id);
                    }
                    onSelect(next);
                  }}
                />
              </th>
            ) : null}
            {columns.map((c, i) => {
              const dir = order?.key === c.key && c.sort ? order.dir : null;
              const first = !selectable && i === 0;
              const last = i === columns.length - 1 && !chevron && !chooser;
              return (
                <th
                  key={c.key}
                  aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={cn(
                    pad,
                    flat ? 'font-normal' : 'font-medium',
                    c.align === 'right' && 'text-right',
                    c.hide && HIDE[c.hide],
                    c.className,
                    head,
                    flat && flatLine(first, last),
                  )}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      onClick={() => cycle(c.key)}
                      className="inline-flex items-center gap-1 rounded-sm font-medium hover:text-accent focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {c.header}
                      {dir === 'asc' ? <ArrowUp className="size-3" /> : null}
                      {dir === 'desc' ? <ArrowDown className="size-3" /> : null}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
            {chevron ? (
              <th
                aria-hidden
                className={cn(
                  'w-8 py-0.5 pl-1 text-right',
                  flat ? 'pr-3' : 'pr-2',
                  head,
                  flat && flatLine(false, !chooser),
                )}
              />
            ) : null}
            {chooser ? (
              // Pinned to the right edge, so a table wider than its pane still shows it.
              <th
                className={cn(
                  'sticky right-0 w-8 py-0.5 text-right',
                  flat ? 'pr-3' : 'pr-2',
                  head,
                  flat && flatLine(!selectable && !columns.length && !chevron, true),
                  'z-20',
                )}
              >
                {chooser}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody onPointerLeave={onRowHover && (() => onRowHover(null))}>
          {/* Loading keeps the header and draws rows the height of real ones, so nothing jumps. */}
          {loading && groupBy ? (
            <tr className={cn(!flat && 'bg-muted/60')}>
              <td colSpan={span} className={flat ? 'py-2' : 'px-4 py-2'}>
                <Skeleton className="h-3 w-28" />
              </td>
            </tr>
          ) : null}
          {loading ? (
            <LoadingRows
              columns={columns}
              pad={pad}
              flat={flat}
              rowsPerSkeleton={rowsPerSkeleton}
              selectable={selectable}
              chevron={chevron}
              chooser={!!chooser}
            />
          ) : (
            (view ?? []).map((row, i, all) => {
              return (
                <Fragment key={row.id}>
                  {groupBy && (i === 0 || groupBy(all[i - 1] as T) !== groupBy(row)) ? (
                    <tr className={cn(!flat && 'bg-muted/60')}>
                      <td
                        colSpan={span}
                        className={cn(
                          'py-1.5 text-label font-semibold text-muted-foreground',
                          flat ? 'px-3' : 'px-4',
                        )}
                      >
                        {groupBy(row)}
                      </td>
                    </tr>
                  ) : null}
                  <tr
                    aria-current={active === row.id || undefined}
                    onClick={() => onRowClick?.(row)}
                    onPointerEnter={onRowHover && (() => onRowHover(row))}
                    // A clickable row is the only way into the detail screens, so it answers the
                    // keyboard too rather than being reachable with a mouse alone.
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={(e) => {
                      if (!onRowClick || e.target !== e.currentTarget || e.repeat) return;
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      onRowClick(row);
                    }}
                    className={cn(
                      'h-row enters',
                      !flat && 'border-border/60 border-b last:border-b-0',
                      // A row the list did not have fades in where it lands: the page after this
                      // one, or a row a filter let through. The rows already drawn are untouched.
                      onRowClick &&
                        (flat
                          ? 'cursor-pointer hover:[&>td]:bg-muted focus-visible:[&>td]:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
                          : 'cursor-pointer transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'),
                      selected?.has(row.id) && (flat ? '[&>td]:bg-accent/5' : 'bg-accent/5'),
                      active === row.id && (flat ? '[&>td]:bg-muted' : 'bg-muted'),
                      rowClassName?.(row),
                    )}
                  >
                    {selectable ? (
                      // biome-ignore lint/a11y/useKeyWithClickEvents: the cell only stops the row click reaching the checkbox
                      <td
                        className={cn(
                          'hidden py-0.5 sm:table-cell',
                          flat ? 'pl-3' : 'pl-4',
                          rounded,
                          flat && i < all.length - 1 && flatLine(true, false),
                        )}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={m.kit_tip_select_row()}
                          className="size-3.5 accent-[var(--accent)]"
                          checked={selected.has(row.id)}
                          onChange={() => toggle(row.id)}
                        />
                      </td>
                    ) : null}
                    {columns.map((c, j) => (
                      <td
                        key={c.key}
                        className={cn(
                          pad,
                          'align-middle',
                          rounded,
                          c.align === 'right' && 'text-right tabular-nums',
                          c.hide && HIDE[c.hide],
                          c.className,
                          flat &&
                            i < all.length - 1 &&
                            flatLine(
                              !selectable && j === 0,
                              j === columns.length - 1 && !chevron && !chooser,
                            ),
                        )}
                      >
                        {c.cell(row)}
                      </td>
                    ))}
                    {chevron ? (
                      <td
                        className={cn(
                          'w-8 py-0.5 pl-1 text-right align-middle',
                          flat ? 'pr-3' : 'pr-2',
                          rounded,
                          flat && i < all.length - 1 && flatLine(false, !chooser),
                        )}
                      >
                        <ChevronRight
                          aria-hidden
                          className="inline-block size-3.5 align-middle text-muted-foreground"
                        />
                      </td>
                    ) : null}
                    {chooser ? (
                      <td
                        className={cn(rounded, flat && i < all.length - 1 && flatLine(false, true))}
                      />
                    ) : null}
                  </tr>
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
      {after}
    </div>
  );
}
