// The messages in the chart's view, newest first, a column for each field of a message, sensor and
// parameter, which a column chooser of its own narrows apart from the chart's picks. The row nearest
// the chart's cursor is lit and scrolled to; pointing at a row moves the cursor to it, and a click
// leaves it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { LoadMore, type SensorSeries, type Unit } from '@/api';
import { nearest } from '@/charts/svg';
import type { Span } from '@/components/domain/timeline';
import { Card } from '@/components/ui/card';
import { type Column, ColumnPicker, DataTable, useShownColumns } from '@/components/ui/table';
import { atExact } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { CONSTANT, fieldsOf, inView, type Point } from './fields';
import type { Item } from './params';

/** Rows drawn at first and added each time the end scrolls into sight. */
const PAGE = 200;

// Kept per unit, as a device sends its own parameters.
const COLUMNS_KEY = 'fs.unit.table';

// Time stays at the left as the table scrolls sideways, so the pinned cell paints the row's hover
// and lit tints itself, opaque, where the rest of the row lets them through.
const PINNED =
  'sticky left-0 z-5 [th&]:z-20 bg-card [tbody>tr:not([aria-current]):hover>&]:bg-[color-mix(in_oklab,var(--color-muted)_60%,var(--color-card))] [tbody>tr[aria-current]>&]:bg-[color-mix(in_oklab,var(--color-accent)_10%,var(--color-card))]';

// Each column as wide as its content; the filler after them takes the rest of the card.
const SNUG = 'w-px';
// Where the columns pass from one picker section to the next, a line a shade over the hairlines.
const SECTION = 'border-l border-input/50';

type Row = { id: string; at: number; point: Point };

/** The table's fields and which are chosen, held above it, as the export writes the same columns. */
export function useMessageColumns(unit: Unit, items: Item[], steps: string[]) {
  const fields = fieldsOf(unit, items, steps);
  const columns = fields.map(
    (f): Column<Row> => ({
      key: f.key,
      header: f.header,
      label: f.label,
      group: f.group,
      fixed: !f.group,
      align: f.text ? 'left' : 'right',
      className: f.group ? SNUG : cn(PINNED, SNUG),
      cell: (r) => f.show(r.point),
    }),
  );
  const picks = useShownColumns(
    `${COLUMNS_KEY}.${unit.id}`,
    columns,
    (c) => !CONSTANT.includes(c.key),
  );
  return { fields, columns, ...picks };
}

export function History({
  series,
  table: { columns, shown: picked, chosen, choose },
  view,
  at,
  onHover,
  onPin,
}: {
  series: SensorSeries;
  table: ReturnType<typeof useMessageColumns>;
  view: Span;
  /** The chart's cursor, when it is pointed or pinned. */
  at: number | null;
  onHover: (at: number | null) => void;
  onPin: (at: number) => void;
}) {
  // The depth belongs to the view: a fresh answer for the same view keeps what was loaded.
  const [depth, setDepth] = useState({ from: view.from, to: view.to, count: PAGE });
  const count = depth.from === view.from && depth.to === view.to ? depth.count : PAGE;
  const box = useRef<HTMLDivElement>(null);
  const rows = useMemo(
    () =>
      inView(series.points, view.from, view.to).map((point) => ({
        id: point.at,
        at: Date.parse(point.at),
        point,
      })),
    [series, view.from, view.to],
  );
  // `nearest` wants times in order, and the rows run newest first.
  const lit =
    at === null || at < view.from || at > view.to || rows.length === 0
      ? -1
      : rows.length - 1 - nearest(rows.map((r) => r.at).reverse(), at);
  const hit = rows[lit] ?? null;
  const shown = Math.max(count, lit + 1);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a move of the lit row or of the view scrolls, never more rows
  useEffect(() => {
    const row = box.current?.querySelector('tbody [aria-current]');
    // The table's own scroll box, which holds it directly.
    const scroller = row?.closest('table')?.parentElement;
    if (!row || !scroller) return;
    // By hand, not scrollIntoView, which would scroll the page too; the sticky header covers the top.
    const outer = scroller.getBoundingClientRect();
    const inner = row.getBoundingClientRect();
    const head = scroller.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    // Centred once it is out of sight, so the messages either side of it show too.
    if (inner.top < outer.top + head || inner.bottom > outer.bottom)
      scroller.scrollTop += inner.top - outer.top - (outer.height + head - inner.height) / 2;
  }, [hit?.id, view.from, view.to]);

  // The sections cost no height: a line before the first column of each one stands for its name.
  const drawn: Column<Row>[] = [
    ...picked.map((c, i) => {
      const next =
        c.key === 'at'
          ? {
              ...c,
              cell: (r: Row) => (
                <button
                  type="button"
                  aria-label={m.unit_button_pin_message({ time: atExact(r.point.at) })}
                  className="rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPin(r.at);
                  }}
                  onFocus={() => onHover(r.at)}
                  onBlur={() => onHover(null)}
                >
                  {c.cell(r)}
                </button>
              ),
            }
          : c;
      return i > 0 && next.group !== picked[i - 1]?.group
        ? { ...next, className: cn(next.className, SECTION) }
        : next;
    }),
    { key: 'filler', header: '', fixed: true, cell: () => null },
  ];
  if (rows.length === 0) return null;
  return (
    <div ref={box} className="min-h-40 flex-1">
      <Card className="flex max-h-full flex-col overflow-hidden">
        <DataTable
          dense
          rows={rows.slice(0, shown)}
          columns={drawn}
          chooser={<ColumnPicker columns={columns} chosen={chosen} onChoose={choose} />}
          height="min-h-0"
          active={hit?.id ?? null}
          // Plain rows on the card with a hairline between them, and the cursor's row in the accent.
          rowClassName={(r) =>
            cn(
              'h-7 border-b border-border bg-card',
              r.id === hit?.id && 'bg-accent/10 hover:bg-accent/10',
            )
          }
          onRowHover={(r) => onHover(r?.at ?? null)}
          onRowClick={(r) => onPin(r.at)}
          after={
            shown < rows.length ? (
              <LoadMore
                key={shown}
                onMore={() => setDepth({ from: view.from, to: view.to, count: shown + PAGE })}
                done={false}
              />
            ) : null
          }
        />
      </Card>
    </div>
  );
}
