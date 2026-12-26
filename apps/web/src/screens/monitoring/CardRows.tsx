// The rows under a unit's card, one a module, and the card's ⋯ that picks which show. While the
// card is edited a row moves by dragging it, by mouse or touch, or with Alt and the arrows, the
// way its chips do; each change is saved as it is made.

import * as Popover from '@radix-ui/react-popover';
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { moveTo } from '@/components/domain/arrange';
import { Boxes, ChevronRight, Ellipsis, GripVertical, Pencil } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useLayer } from '@/components/ui/field/shared';
import { MENU_ROW, MenuCheck } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { ghostStyle, useDrag } from '../events/drag';
import { MODULES, type ModuleKey } from './modules';
import { type CardRow, placeRow, type Rows, shiftRow, showRow } from './rows';

const ROW = 'flex w-full items-center gap-2.5 px-4 py-2 text-left text-body';
const STEP: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };

const moduleOf = (key: CardRow) => MODULES.find((mod) => mod.key === key);

function Face({ row, value, end }: { row: CardRow; value: ReactNode; end: ReactNode }) {
  const item = moduleOf(row);
  if (!item) return null;
  return (
    <>
      <item.icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium">{item.label}</span>
      <span className="tabular-nums min-w-0 flex-1 truncate text-right text-label text-muted-foreground">
        {value}
      </span>
      {end}
    </>
  );
}

export function CardRows({
  rows,
  onRows,
  values,
  editing,
  onModule,
}: {
  rows: Rows;
  onRows: (next: Rows) => void;
  /** What each row says is behind it. */
  values: Record<CardRow, ReactNode>;
  editing: boolean;
  onModule: (key: ModuleKey) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const shown = rows.filter((r) => r.on).map((r) => r.key);
  const { drag, start } = useDrag<number>(
    (_, y) => {
      for (const slot of list.current?.querySelectorAll<HTMLElement>('[data-slot]') ?? []) {
        const r = slot.getBoundingClientRect();
        if (y >= r.top && y <= r.bottom) return Number(slot.dataset.slot);
      }
      return null;
    },
    (key, to) => onRows(placeRow(rows, key as CardRow, to)),
    true,
  );
  const order = drag ? moveTo(shown, drag.from, drag.over) : shown;
  const grip = <GripVertical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;

  function shift(e: KeyboardEvent, key: CardRow) {
    const by = e.altKey ? STEP[e.key] : undefined;
    if (!by) return;
    e.preventDefault();
    onRows(shiftRow(rows, key, by));
    // The moved row is a new node where React put it, and focus does not follow on its own.
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-row="${key}"]`)?.focus(),
    );
  }

  if (!shown.length) return null;
  return (
    <ul
      ref={list}
      className={cn(
        'divide-y divide-border border-t border-border',
        drag && 'select-none **:cursor-grabbing!',
      )}
    >
      {order.map((key, i) => (
        <li key={key} data-slot={i}>
          {editing ? (
            <button
              type="button"
              data-row={key}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onPointerDown={(e) => start(e, key, shown.indexOf(key))}
              onKeyDown={(e) => shift(e, key)}
              className={cn(
                ROW,
                'cursor-grab touch-none outline-none focus-visible:bg-muted',
                key === drag?.id && 'invisible',
              )}
            >
              <Face row={key} value={values[key]} end={grip} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onModule(key)}
              className={cn(ROW, 'transition-colors hover:bg-muted')}
            >
              <Face
                row={key}
                value={values[key]}
                end={<ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
              />
            </button>
          )}
        </li>
      ))}
      {drag
        ? createPortal(
            <div
              aria-hidden
              className={cn(
                ROW,
                'pointer-events-none fixed top-0 left-0 z-50 rounded-md bg-card shadow-pop',
              )}
              style={ghostStyle(drag)}
            >
              <Face row={drag.id as CardRow} value={values[drag.id as CardRow]} end={grip} />
            </div>,
            document.body,
          )
        : null}
    </ul>
  );
}

/** The card's ⋯: editing its chips and the unit's groups, then each module row with a check to show or hide it. */
export function CardMenu({
  rows,
  onRows,
  onEdit,
  onGroups,
}: {
  rows: Rows;
  onRows: (next: Rows) => void;
  onEdit: () => void;
  /** Opens the unit's groups; absent for a person who may not change them. */
  onGroups?: () => void;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={m.kit_tip_more()} title={m.kit_tip_more()}>
          <Ellipsis className="size-4" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          // Escape closes the menu alone, not the unit under it, which monitoring closes on Escape.
          onEscapeKeyDown={(e) => e.stopPropagation()}
          className="z-50 w-52 rounded-md border border-border bg-card p-1 shadow-pop"
        >
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
            className={cn(MENU_ROW, '[&_svg]:text-muted-foreground')}
          >
            <Pencil />
            {m.monitoring_menu_edit_chips()}
          </button>
          {onGroups ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onGroups();
              }}
              className={cn(MENU_ROW, '[&_svg]:text-muted-foreground')}
            >
              <Boxes />
              {m.monitoring_menu_unit_groups()}
            </button>
          ) : null}
          <div className="-mx-1 my-1 h-px bg-border" />
          {rows.map((r) => {
            const item = moduleOf(r.key);
            return item ? (
              <MenuCheck
                key={r.key}
                label={
                  <>
                    <item.icon className="size-3.5 text-muted-foreground" />
                    {item.label}
                  </>
                }
                checked={r.on}
                onChange={(on) => onRows(showRow(rows, r.key, on))}
              />
            ) : null;
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
