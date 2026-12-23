// The table a run answers with: header, rows, the totals line and the row count under them.
// Nothing run yet, nothing in the window and a table are three different states, not one.

import type { ReportResult, ReportTemplate } from '@/api';
import { Credits } from '@/components/domain/Credits';
import { Loader2, Report } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { type Column, DataTable, type Order, sortRows } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';
import { alarming, format, heading } from './cells';
import { EdgeFade } from './EdgeFade';

type Line = { id: string; cells: ReportResult['rows'][number] };
export type Sort = NonNullable<ReportTemplate['sort']>[number] | null;

/** The run with its rows in this order; the totals are a row apart, so they stay last. */
export function ordered(result: ReportResult, sort: Sort): ReportResult {
  if (!sort) return result;
  return {
    ...result,
    rows: sortRows(result.rows, (row) => row[sort.by] ?? null, sort.dir ?? 'asc'),
  };
}

/**
 * A run's rows in the shared table, its totals as the last row, which no sort moves.
 * With `onSort` the headers sort; the sort is the caller's, so a click asks rather than sorts.
 */
export function ReportGrid({
  result,
  sort = null,
  onSort,
}: {
  result: ReportResult;
  sort?: Sort;
  onSort?: (sort: Sort) => void;
}) {
  const rows = result.rows.map((cells, i) => ({ id: String(i), cells }));
  const lines: Line[] = result.totals ? [...rows, { id: 'totals', cells: result.totals }] : rows;
  const columns: Column<Line>[] = result.columns.map((column) => ({
    key: column.key,
    header: heading(column),
    align: column.align === 'right' ? 'right' : 'left',
    // A narrow pane scrolls the table sideways rather than growing a row past the header.
    className: 'whitespace-nowrap',
    cell: (line) => {
      const value = line.cells[column.key];
      if (value === undefined) return line.id === 'totals' ? '' : '—';
      const text = format(value, column.shape);
      return alarming(column.key, value) ? <Badge tone="danger">{text}</Badge> : text;
    },
    sort: onSort ? (line) => line.cells[column.key] ?? null : undefined,
  }));
  return (
    <DataTable
      rows={lines}
      columns={columns}
      order={sort && { key: sort.by, dir: sort.dir ?? 'asc' }}
      onOrder={
        onSort &&
        ((order: Order) =>
          onSort(
            order && (order.dir === 'desc' ? { by: order.key, dir: 'desc' } : { by: order.key }),
          ))
      }
      pinLast={!!result.totals}
      rowClassName={(line) => line.id === 'totals' && 'border-t border-border font-medium'}
    />
  );
}

export function ResultTable({
  result,
  busy,
  sort,
  onSort,
}: {
  result: ReportResult | null;
  busy: boolean;
  sort: Sort;
  onSort: (sort: Sort) => void;
}) {
  const count = result?.rows.length ?? 0;
  return (
    <Card className="relative min-w-0 overflow-hidden">
      {!result || (count === 0 && busy) ? (
        busy ? (
          <div className="space-y-2 p-4">
            <Skeletons n={6} className="h-8 w-full" />
          </div>
        ) : (
          <EmptyState icon={<Report />} title={m.reports_empty_not_run()} />
        )
      ) : count === 0 ? (
        <EmptyState
          icon={<Report />}
          title={m.common_empty_nothing_in_period()}
          text={m.common_text_nothing_in_period()}
        />
      ) : (
        <>
          <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : undefined}>
            <EdgeFade>
              <ReportGrid result={result} sort={sort} onSort={onSort} />
            </EdgeFade>
          </div>
          {busy ? (
            <Loader2
              aria-label={m.reports_tip_running()}
              className="absolute top-3 right-3 size-4 animate-spin text-muted-foreground"
            />
          ) : null}
          <div className="tabular-nums border-t border-border px-4 py-2 text-label text-muted-foreground">
            {m.reports_text_rows({ count })}
            <Credits credits={result.credits} />
          </div>
        </>
      )}
    </Card>
  );
}
