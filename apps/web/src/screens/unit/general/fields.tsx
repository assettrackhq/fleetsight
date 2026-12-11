// The Fields row: every field the data has, ticked to show and dragged into the order shown.

import { type ReactNode, useState } from 'react';
import { GripVertical } from '@/components/icons';
import { Check } from '@/components/ui/field';
import type { Field } from './data/model';

/** Picked keys first in their order, then the rest; an empty pick means every field. */
export function orderOf(all: Field[], picked: string[]): { field: Field; on: boolean }[] {
  const on = picked.length === 0 ? all.map((f) => f.key) : picked;
  const first = on.flatMap((k) => all.filter((f) => f.key === k));
  return [
    ...first.map((field) => ({ field, on: true })),
    ...all.filter((f) => !on.includes(f.key)).map((field) => ({ field, on: false })),
  ];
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
  const toggle = (key: string, on: boolean) =>
    onChange(keysOn(rows.map((r) => (r.field.key === key ? { ...r, on } : r))));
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
          onDragStart={() => setDragging(field.key)}
          onDragEnd={() => setDragging(null)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => dropOn(field.key)}
          className="flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-muted/50"
        >
          <GripVertical
            className={on ? 'size-3.5 cursor-grab text-muted-foreground' : 'size-3.5 opacity-0'}
            aria-hidden
          />
          <Check label={field.label} checked={on} onChange={(next) => toggle(field.key, next)} />
          {on && aside ? <span className="ml-auto">{aside(field.key)}</span> : null}
        </li>
      ))}
    </ul>
  );
}
