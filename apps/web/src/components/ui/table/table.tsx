// One table for every list in the app: columns are data, not markup.
// Handles loading, empty, row click, optional selection and a footer count in a single place.

import { Fragment, type ReactNode, useContext, useMemo, useState } from 'react';
import { useAppearance } from '@/app/appearance';
import { ArrowDown, ArrowUp } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { cn } from '@/lib/cn';
import { useStepKeys } from '@/lib/keys';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { Skeleton } from '../feedback';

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

export type Order = { key: string; dir: 'asc' | 'desc' } | null;

export function compare(a: string | number | null, b: string | number | null) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** The rows by `by`, `dir` first; empty values stay last whichever way the column runs. */
export function sortRows<T>(
  rows: T[],
  by: (row: T) => string | number | null,
  dir: 'asc' | 'desc',
) {
  const sign = dir === 'asc' ? 1 : -1;
  const keyed = rows.map((row) => ({ row, v: by(row) }));
  keyed.sort((a, b) =>
    a.v === null || b.v === null ? compare(a.v, b.v) : sign * compare(a.v, b.v),
  );
  return keyed.map((k) => k.row);
}

const HIDE: Record<NonNullable<Column<unknown>['hide']>, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
};

export function DataTable<T extends { id: string }>({
  rows,
  columns,
  loading,
  empty,
  onRowClick,
  selected,
  onSelect,
  rowsPerSkeleton = 8,
  dense,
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
  /** Small type and tight rows, for a pane beside the map. */
  dense?: boolean;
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
  const [own, setOwn] = useState<Order>(() => {
    const saved = sortKey ? readLocal(sortKey, '') : '';
    const at = saved.lastIndexOf(':');
    return at > 0
      ? { key: saved.slice(0, at), dir: saved.slice(at + 1) === 'desc' ? 'desc' : 'asc' }
      : null;
  });
  const order = onOrder ? (held ?? null) : own;
  const sortBy = order ? columns.find((c) => c.key === order.key)?.sort : undefined;
  const view = useMemo(() => {
    if (!rows || !order || !sortBy) return rows;
    const body = pinLast ? rows.slice(0, -1) : rows;
    return [...sortRows(body, sortBy, order.dir), ...rows.slice(body.length)];
  }, [rows, order, sortBy, pinLast]);
  // Headings over rows in another order would lie, so a sort drops them.
  const groupBy = sortBy ? undefined : groupOf;
  const cycle = (key: string) => {
    const next: Order =
      order?.key !== key ? { key, dir: 'asc' } : order.dir === 'asc' ? { key, dir: 'desc' } : null;
    if (onOrder) return onOrder(next);
    setOwn(next);
    if (sortKey) writeLocal(sortKey, next ? `${next.key}:${next.dir}` : '');
  };
  const head = height && 'sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--color-border)]';
  const flat = useContext(FlatHost);
  // Every row is the header's height, h-row: a cell's own control (h-control) fits inside the padding.
  const { density } = useAppearance();
  const tight = dense ?? density === 'compact';
  const edge = flat
    ? 'first:pl-0 last:pr-0'
    : tight
      ? 'first:pl-4 last:pr-4'
      : 'first:pl-3 last:pr-3 sm:first:pl-4 sm:last:pr-4';
  const pad = cn(tight ? 'px-2 py-0.5 whitespace-nowrap' : 'px-2 py-0.5 sm:px-3', edge);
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
    <div className={cn('overflow-x-auto', height && cn('overflow-y-auto', height))}>
      <table
        className={cn(
          'w-full border-collapse',
          tight ? 'tabular-nums text-label' : 'text-field leading-5',
        )}
      >
        <thead>
          {/* A sticky header draws its rule as a shadow, since a collapsed border scrolls away; both would double it. */}
          <tr
            className={cn(
              'h-row text-left text-label',
              flat ? 'text-muted-foreground' : 'bg-muted text-foreground [&>th]:bg-muted',
              !height && 'border-b border-border',
            )}
          >
            {onSelect && selected ? (
              <th className={cn('hidden w-9 py-0.5 sm:table-cell', flat ? 'pl-0' : 'pl-4', head)}>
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
            {columns.map((c) => {
              const dir = order?.key === c.key && c.sort ? order.dir : null;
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
            {chooser ? (
              // Pinned to the right edge, so a table wider than its pane still shows it.
              <th
                className={cn(
                  'sticky right-0 w-8 py-0.5 text-right',
                  flat ? 'pr-0' : 'pr-2',
                  head,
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
              <td colSpan={columns.length} className={flat ? 'py-2' : 'px-4 py-2'}>
                <Skeleton className="h-3 w-28" />
              </td>
            </tr>
          ) : null}
          {loading
            ? Array.from({ length: rowsPerSkeleton }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
                <tr key={i} className="h-row border-border/60 border-b last:border-b-0">
                  {columns.map((c) => (
                    <td key={c.key} className={cn(pad, c.hide && HIDE[c.hide])}>
                      <Skeleton className="h-3.5 w-full max-w-32" />
                    </td>
                  ))}
                </tr>
              ))
            : (view ?? []).map((row, i, all) => {
                return (
                  <Fragment key={row.id}>
                    {groupBy && (i === 0 || groupBy(all[i - 1] as T) !== groupBy(row)) ? (
                      <tr className={cn(!flat && 'bg-muted/60')}>
                        <td
                          colSpan={
                            columns.length + (onSelect && selected ? 1 : 0) + (chooser ? 1 : 0)
                          }
                          className={cn(
                            'py-1.5 text-label font-semibold text-muted-foreground',
                            flat ? 'px-0' : 'px-4',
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
                        'border-border/60 border-b last:border-b-0',
                        // A row the list did not have fades in where it lands: the page after this
                        // one, or a row a filter let through. The rows already drawn are untouched.
                        onRowClick &&
                          'cursor-pointer transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                        selected?.has(row.id) && 'bg-accent/5',
                        active === row.id && 'bg-muted',
                        rowClassName?.(row),
                      )}
                    >
                      {onSelect && selected ? (
                        // biome-ignore lint/a11y/useKeyWithClickEvents: the cell only stops the row click reaching the checkbox
                        <td
                          className={cn('hidden py-0.5 sm:table-cell', flat ? 'pl-0' : 'pl-4')}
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
                      {columns.map((c) => (
                        <td
                          key={c.key}
                          className={cn(
                            pad,
                            'align-middle',
                            c.align === 'right' && 'text-right tabular-nums',
                            c.hide && HIDE[c.hide],
                            c.className,
                          )}
                        >
                          {c.cell(row)}
                        </td>
                      ))}
                      {chooser ? <td /> : null}
                    </tr>
                  </Fragment>
                );
              })}
        </tbody>
      </table>
      {after}
    </div>
  );
}
