// The Fields row: every field the data has, ticked to show and dragged into the order shown.

import { type ReactNode, useState } from 'react';
import { GripVertical } from '@/components/icons';
import { Check } from '@/components/ui/field';
import { mergeShown } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import type { Field } from './data/model';

/** Picked keys first in their order, then the rest; an empty pick means every field. */
export function orderOf(all: Field[], picked: string[]): { field: Field; on: boolean }[] {
  const on = picked.length === 0 ? all.map((f) => f.key) : [...new Set(picked)];
  const first = on.flatMap((k) => all.filter((f) => f.key === k));
  return [
    ...first.map((field) => ({ field, on: true })),
    ...all.filter((f) => !on.includes(f.key)).map((field) => ({ field, on: false })),
  ];
}

/** `next`, as picked here, with the fields this unit hides put back where the card had them: other
 *  units read the same card. */
export function keptFields(all: Field[], picked: string[], next: string[]): string[] {
  if (!all.some((f) => f.hidden)) return next;
  const row = (r: { field: Field; on: boolean }) => ({ key: r.field.key, on: r.on });
  const visible = all.filter((f) => !f.hidden);
  return mergeShown(orderOf(all, picked).map(row), orderOf(visible, next).map(row))
    .filter((r) => r.on)
    .map((r) => r.key);
}

/** Moves one key by a step; a step past either end leaves the list as it is. */
export function moveKey(keys: string[], key: string, by: -1 | 1): string[] {
  const at = keys.indexOf(key);
  const to = at + by;
  if (at < 0 || to < 0 || to >= keys.length) return keys;
  const next = [...keys];
  const [one] = next.splice(at, 1);
  if (one) next.splice(to, 0, one);
  return next;
}

export function FieldsPicker({
  all,
  picked,
  onChange,
  aside,
}: {
  all: Field[];
  picked: string[];
  onChange: (next: string[]) => void;
  /** A picked field's own setting at the row's end, such as how a report column adds up. */
  aside?: (key: string) => ReactNode;
}) {
  const rows = orderOf(all, picked);
  const [dragging, setDragging] = useState<string | null>(null);
  const keysOn = (list: typeof rows) => list.filter((r) => r.on).map((r) => r.field.key);
  const checked = keysOn(rows);
  const onlyOne = checked.length === 1;
  const toggle = (key: string, on: boolean) =>
    onChange(keysOn(rows.map((r) => (r.field.key === key ? { ...r, on } : r))));
  const move = (key: string, by: -1 | 1) => {
    const next = moveKey(checked, key, by);
    if (next !== checked) onChange(next);
  };
  const dropOn = (target: string) => {
    if (!dragging || dragging === target) return;
    const next = rows.filter((r) => r.field.key !== dragging);
    const moved = rows.find((r) => r.field.key === dragging);
    if (!moved) return;
    next.splice(
      next.findIndex((r) => r.field.key === target),
      0,
      moved,
    );
    onChange(keysOn(next));
  };
  return (
    <ul className="space-y-0.5">
      {rows.map(({ field, on }) => (
        <li
          key={field.key}
          draggable={on}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/plain', field.key);
            e.dataTransfer.effectAllowed = 'move';
            setDragging(field.key);
          }}
          onDragEnd={() => setDragging(null)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => dropOn(field.key)}
          className="flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-muted/50"
        >
          <button
            type="button"
            disabled={!on}
            aria-label={m.unit_field_reorder({ name: field.label })}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault();
              move(field.key, e.key === 'ArrowUp' ? -1 : 1);
            }}
            className={
              on
                ? 'shrink-0 cursor-grab rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
                : 'pointer-events-none opacity-0'
            }
          >
            <GripVertical className="size-3.5" aria-hidden />
          </button>
          <Check
            label={field.label}
            checked={on}
            disabled={on && onlyOne}
            onChange={(next) => toggle(field.key, next)}
          />
          {on && aside ? <span className="ml-auto">{aside(field.key)}</span> : null}
        </li>
      ))}
    </ul>
  );
}
