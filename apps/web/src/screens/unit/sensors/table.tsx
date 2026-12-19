// A short table edited in place: a row of fields per item, a remove button at its end, Add under
// the rows. Enter moves to the same field a row down, past the last row into a new one. The owner
// holds the rows as text and keeps an edit when a field loses focus.

import {
  type ClipboardEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from 'react';
import { Plus, X } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** A field in a row, as narrow as its column. */
export function CellInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <Input className={cn('min-w-0 px-2 tabular-nums', className)} {...props} />;
}

const fieldsOf = (row: Element | null | undefined) =>
  Array.from(row?.querySelectorAll<HTMLElement>('input, textarea, button[data-cell]') ?? []);

export function EditTable({
  label,
  columns,
  rows,
  onAdd,
  onRemove,
  onSettle,
  onPaste,
  min = 0,
  disabled,
}: {
  label: string;
  /** A head and a grid track (`1fr`, `2fr`) per column. */
  columns: { label: string; width: string }[];
  /** Each row's cells, one per column. */
  rows: ReactNode[][];
  onAdd: () => void;
  onRemove: (index: number) => void;
  /** A field lost focus: the edit is kept. */
  onSettle?: () => void;
  onPaste?: (e: ClipboardEvent<HTMLElement>) => void;
  /** The fewest rows: at this many none is removed. */
  min?: number;
  disabled?: boolean;
}) {
  const flat = useContext(FlatHost);
  const body = useRef<HTMLDivElement>(null);
  // The column to focus in the last row once a row is added, or null.
  const focus = useRef<number | null>(null);
  useEffect(() => {
    if (focus.current === null) return;
    fieldsOf(body.current?.lastElementChild)[focus.current]?.focus();
    focus.current = null;
  });

  const add = (column = 0) => {
    focus.current = column;
    onAdd();
  };
  const down = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const row = e.target.closest('[data-row]');
    const column = fieldsOf(row).indexOf(e.target);
    const next = row?.nextElementSibling;
    if (next) fieldsOf(next)[column]?.focus();
    else add(column);
  };

  if (!rows.length && disabled)
    return (
      <p className="px-4 py-1.5 text-body text-muted-foreground opacity-50">
        {m.common_badge_none()}
      </p>
    );
  return (
    // The paste target holds Add too, so a spreadsheet pastes into a table with no rows yet.
    <fieldset
      aria-label={label}
      className={cn('grid min-w-0 gap-1 pb-1', !flat && 'px-2')}
      onBlur={onSettle}
      onPaste={onPaste}
      onKeyDown={down}
    >
      {rows.length ? (
        <div
          className="grid min-w-0 items-center gap-x-1.5 gap-y-1"
          style={{
            gridTemplateColumns: [
              ...columns.map((c) => c.width),
              ...(disabled ? [] : ['auto']),
            ].join(' '),
          }}
        >
          <div className="col-span-full grid grid-cols-subgrid">
            {columns.map((c) => (
              <span
                key={`${c.label}-${c.width}`}
                className="px-2 text-caption text-muted-foreground"
              >
                {c.label}
              </span>
            ))}
          </div>
          <div ref={body} className="col-span-full grid grid-cols-subgrid gap-y-1">
            {rows.map((cells, i) => (
              // Chromium ignores subgrid on a fieldset, which would collapse the columns.
              // biome-ignore lint/a11y/useSemanticElements: see above
              <div
                // Rows are text being typed, with nothing steadier than their place to key them by.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                key={i}
                data-row
                role="group"
                aria-label={m.unit_table_row({ row: i + 1 })}
                className="col-span-full grid grid-cols-subgrid items-center"
              >
                {cells.map((cell, c) => (
                  <div
                    key={`${columns[c]?.label}-${columns[c]?.width}`}
                    className="flex min-w-0 gap-1"
                  >
                    {cell}
                  </div>
                ))}
                {disabled ? null : (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={m.unit_tip_remove_row({ row: i + 1 })}
                    title={m.common_button_remove()}
                    disabled={rows.length <= min}
                    onClick={() => onRemove(i)}
                  >
                    <X className="size-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {disabled ? null : (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          icon={<Plus className="size-3.5" />}
          onClick={() => add()}
        >
          {m.common_button_add()}
        </Button>
      )}
    </fieldset>
  );
}
