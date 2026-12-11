// A view's cards on the dashboards' twelve-column grid, fitted to the screen. Read, the cards only
// show; editing, they are moved and resized from any edge, a click picks one for the panel, and a
// drag across empty cells draws where a new one goes.

import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type Me, type Trips, useLoad } from '@/api';
import { inkAt } from '@/charts/tones';
import { Edges, useArrange } from '@/components/domain/arrange';
import { GridCells, WidgetFrame } from '@/components/domain/Widget';
import { SplitView } from '@/components/layout/SplitView';
import { useCompare } from '@/domain/compare';
import { GRID_GAP } from '@/domain/dashboards';
import { useGrouping } from '@/domain/grouping';
import type { When } from '@/domain/period';
import { cn } from '@/lib/cn';
import { sized, titleOf, useTemplateNames } from './cards';
import { sourceOf } from './data';
import type { Scope, UnitTab } from './data/model';
import { COLS, flow, pin, placed, ROW, rowsOf, type Spot } from './layout';
import type { Card } from './views';

const SPARE_ROWS = 6;
/** A click on an empty cell, rather than a drag, starts a card this big there. */
const CLICKED = { w: 3, h: 2 };

type Cell = { x: number; y: number };

/** The rectangle two cells span, corners included. */
const spanOf = (a: Cell, b: Cell): Spot => {
  if (a.x === b.x && a.y === b.y) return { x: Math.min(a.x, COLS - CLICKED.w), y: a.y, ...CLICKED };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
};

export function ViewGrid({
  scope,
  me,
  when,
  cards,
  editing = false,
  onChange,
  picked = null,
  onPick,
  aside = null,
  drawn = null,
  onDraw,
}: {
  /** One unit on a unit's page; the units a dashboard is about. */
  scope: Scope;
  me: Me;
  when: When;
  cards: Card[];
  editing?: boolean;
  onChange?: (cards: Card[]) => void;
  picked?: string | null;
  onPick?: (key: string) => void;
  aside?: ReactNode;
  /** Where a card is about to go, kept drawn while its data is picked. */
  drawn?: Spot | null;
  /** Editing, a drag across empty cells, or a click on one, asks for a card there. */
  onDraw?: (spot: Spot) => void;
}) {
  const [, setParams] = useSearchParams();
  const grid = useRef<HTMLDivElement>(null);
  const change = onChange ?? (() => {});
  const { shown, active, grip, edge } = useArrange(
    cards,
    (next, key) => change(pin(next, key)),
    sized,
    grid,
    COLS,
  );
  const { earlier } = useCompare();
  const { by } = useGrouping();
  const names = useTemplateNames(cards);
  const { from, to } = when.period;
  const { data: trips } = useLoad<Trips>(
    scope.unit ? `/vehicles/${scope.unit.id}/trips?from=${from}&to=${to}` : null,
  );
  const items = flow(shown, active);
  const rows = rowsOf(items.map((i) => i.layout));
  // Editing, empty rows wait below the cards, so a card has somewhere to grow or go.
  const room = rows + SPARE_ROWS;
  const [drawing, setDrawing] = useState<{ from: Cell; to: Cell } | null>(null);
  /** The cell under the pointer, or null while the cards stack rather than sit in columns. */
  const cellAt = (e: PointerEvent<HTMLElement>): Cell | null => {
    const el = grid.current;
    const style = el ? getComputedStyle(el) : null;
    const cols = style ? style.gridTemplateColumns.split(' ') : [];
    if (!el || !style || cols.length !== COLS) return null;
    const track = Number.parseFloat(cols[0] ?? '') + (Number.parseFloat(style.columnGap) || 0);
    const box = el.getBoundingClientRect();
    const clamp = (n: number, most: number) => Math.min(Math.max(Math.floor(n), 0), most);
    return {
      x: clamp((e.clientX - box.left) / track, COLS - 1),
      y: clamp((e.clientY - box.top) / (ROW + GRID_GAP), room - 1),
    };
  };
  const draw =
    editing && onDraw
      ? {
          onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
            // Only the grid's own empty cells: a press on a card belongs to the card.
            if (e.target !== e.currentTarget || e.button !== 0 || e.pointerType === 'touch') return;
            const cell = cellAt(e);
            if (!cell) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrawing({ from: cell, to: cell });
          },
          onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
            const cell = drawing && cellAt(e);
            if (cell && (cell.x !== drawing.to.x || cell.y !== drawing.to.y))
              setDrawing({ ...drawing, to: cell });
          },
          onPointerUp: () => {
            if (drawing) onDraw(spanOf(drawing.from, drawing.to));
            setDrawing(null);
          },
          onPointerCancel: () => setDrawing(null),
        }
      : {};
  const outline = drawing ? spanOf(drawing.from, drawing.to) : editing ? drawn : null;
  const go = (tab: UnitTab, open?: string, view?: string) =>
    setParams((p) => {
      if (tab === 'general') p.delete('tab');
      else p.set('tab', tab);
      if (open) p.set('open', open);
      else p.delete('open');
      if (view) p.set('view', view);
      else p.delete('view');
      return p;
    });

  return (
    <div className="min-h-0 flex-1">
      <SplitView fill editor aside={aside}>
        <div className="@container h-full overflow-x-hidden overflow-y-auto">
          <div className="relative">
            {editing ? (
              <div className="hidden @2xl:block">
                <GridCells rows={room} rowHeight={ROW} columns={COLS} />
              </div>
            ) : null}
            <div
              ref={grid}
              {...draw}
              className={cn(
                'grid grid-cols-1 gap-3 @2xl:grid-cols-12',
                (active || drawing) && 'select-none',
                draw.onPointerDown && '@2xl:pointer-fine:cursor-crosshair',
              )}
              style={{
                gridAutoRows: `${ROW}px`,
                ...(editing ? { minHeight: room * (ROW + GRID_GAP) - GRID_GAP } : {}),
              }}
            >
              {items.map((item, index) => {
                const source = sourceOf(item.config.data);
                const where = placed(item.layout);
                const put = (config: typeof item.config) =>
                  change(cards.map((c) => (c.key === item.key ? { ...c, config } : c)));
                return (
                  <WidgetFrame
                    key={item.key}
                    title={titleOf(item, names)}
                    editing={editing}
                    selected={picked === item.key}
                    onSelect={() => onPick?.(item.key)}
                    flush={source.flush?.(item.config.show) ?? false}
                    // Narrow, the cards run one under another, each as tall as it is on the grid.
                    className={cn(
                      '[grid-row:span_var(--h)] @2xl:[grid-column:var(--col)] @2xl:[grid-row:var(--row)]',
                      active === item.key && 'z-10 opacity-80',
                    )}
                    style={
                      {
                        '--col': where.gridColumn,
                        '--row': where.gridRow,
                        '--h': item.h,
                        ...inkAt(index),
                      } as CSSProperties
                    }
                    head={
                      editing
                        ? {
                            ...grip(item.key),
                            className: cn(
                              '@2xl:pointer-fine:cursor-grab',
                              active === item.key && '@2xl:pointer-fine:cursor-grabbing',
                            ),
                          }
                        : undefined
                    }
                    edges={editing ? <Edges bind={(axis) => edge(item, axis)} /> : undefined}
                  >
                    <source.Body
                      scope={scope}
                      me={me}
                      config={item.config}
                      period={when.period}
                      earlier={earlier}
                      by={by}
                      trips={trips}
                      go={go}
                      onConfig={put}
                    />
                  </WidgetFrame>
                );
              })}
              {/* Last, so the cards stay the grid's first children in the order arrange reads. */}
              {outline ? (
                <div
                  aria-hidden
                  style={placed(outline)}
                  className="pointer-events-none hidden rounded-lg border-2 border-dashed border-accent bg-accent/5 @2xl:block"
                />
              ) : null}
            </div>
          </div>
        </div>
      </SplitView>
    </div>
  );
}
