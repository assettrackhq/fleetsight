import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useState } from 'react';
import { Columns3 } from '@/components/icons';
import { useLayer } from '@/components/ui/field/shared';
import { usePersisted } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { SearchField } from '../field';
import { MenuCheck } from '../menu';
import { CHOICE, chose, chosenOf, withAbsent } from './choice';
import type { Column } from './table';

const BULK =
  'flex-1 rounded-md py-1.5 text-label text-muted-foreground hover:bg-muted disabled:pointer-events-none disabled:opacity-40';

/**
 * Which of a table's columns someone chose to see, kept in this browser under `key`. A column
 * that is gone from the data drops out; the fixed ones are always there; one the choice has not
 * met takes its default.
 */
export function useShownColumns<T>(
  key: string,
  columns: Column<T>[],
  defaults: string[] | ((column: Column<T>) => boolean),
  /** Columns this table has nothing for: neither shown nor offered, and kept in the choice. */
  absent: string[] = [],
) {
  // Unsaved, the choice is the defaults; a rule rather than a list covers columns that only
  // exist once the data is in, such as a unit's sensors.
  const [saved, save] = usePersisted(key, '', CHOICE);
  const keys = columns.map((c) => c.key);
  const on = (k: string) =>
    typeof defaults === 'function'
      ? columns.some((c) => c.key === k && defaults(c))
      : defaults.includes(k);
  const chosen = chosenOf(saved ?? { shown: [], seen: [] }, keys, on);
  const offered = columns.filter((c) => !absent.includes(c.key));
  const shown = offered.filter((c) => c.fixed || chosen.includes(c.key));
  const choose = (next: string[]) => save(chose(saved, withAbsent(next, chosen, absent), keys));
  return { shown, offered, chosen, choose };
}

/**
 * The button that opens the list of every column, grouped, with a filter for a long one. A ⌘ or
 * Ctrl click on a column shows that one alone.
 */
export function ColumnPicker<T>({
  columns,
  chosen,
  onChoose,
}: {
  columns: Column<T>[];
  chosen: string[];
  onChoose: (next: string[]) => void;
}) {
  const layer = useLayer();
  const [text, setText] = useState('');
  const offered = columns.filter((c) => !c.fixed);
  const name = (c: Column<T>) => c.label ?? (typeof c.header === 'string' ? c.header : c.key);
  const match = offered.filter((c) => name(c).toLowerCase().includes(text.toLowerCase()));
  const groups = [...new Set(match.map((c) => c.group ?? ''))];
  const on = offered.filter((c) => chosen.includes(c.key)).length;
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger
        className="inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-label={m.common_term_columns()}
        title={m.kit_tip_columns_shown({ shown: on, total: offered.length })}
      >
        <Columns3 className="size-3.5" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={layer}>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 w-64 rounded-md border border-border bg-card p-2 shadow-pop"
        >
          {offered.length > 10 ? (
            <SearchField
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              placeholder={m.kit_field_find_column()}
              className="mb-2"
            />
          ) : null}
          <div className="mb-1 flex gap-1">
            <button
              type="button"
              className={BULK}
              disabled={on === offered.length}
              onClick={() => onChoose(offered.map((c) => c.key))}
            >
              {m.kit_button_select_all()}
            </button>
            <button type="button" className={BULK} disabled={on === 0} onClick={() => onChoose([])}>
              {m.common_button_clear()}
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto">
            {groups.map((g) => (
              <div key={g || 'columns'} className="mb-1.5">
                {g ? (
                  <p className="px-2.5 pt-2 pb-1 text-label text-muted-foreground">{g}</p>
                ) : null}
                {match
                  .filter((c) => (c.group ?? '') === g)
                  .map((c) => (
                    // A modifier click is caught before the label passes it on to the box.
                    <div
                      key={c.key}
                      onClickCapture={(e) => {
                        if (!e.metaKey && !e.ctrlKey) return;
                        e.preventDefault();
                        onChoose([c.key]);
                      }}
                    >
                      <MenuCheck
                        label={name(c)}
                        checked={chosen.includes(c.key)}
                        onChange={() =>
                          onChoose(
                            chosen.includes(c.key)
                              ? chosen.filter((k) => k !== c.key)
                              : [...chosen, c.key],
                          )
                        }
                      />
                    </div>
                  ))}
              </div>
            ))}
            {match.length === 0 ? (
              <p className="px-2.5 py-2 text-label text-muted-foreground">
                {m.kit_empty_no_such_column()}
              </p>
            ) : null}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
