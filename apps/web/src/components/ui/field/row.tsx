import {
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useId,
} from 'react';
import { cn } from '@/lib/cn';
import { DateField, TimeField } from './date.js';
import { Select } from './select.js';
import { Input, Label, SearchField, Textarea } from './text.js';

/// Which controls a `<label for>` may name: the native ones. Radix's select and our time field are
/// a button and a fieldset, which `for` cannot reach, so they are named by `aria-label` instead.
const FOR_ATTR = new Set<unknown>([Input, Textarea, SearchField]);
const ARIA_LABEL = new Set<unknown>([Select, DateField, TimeField]);

/** Label, control, and the one line that says what the setting does, in the order people read them. */
export function Row({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const only = Children.toArray(children);
  const one =
    only.length === 1 && isValidElement(only[0])
      ? (only[0] as ReactElement<{ id?: string; 'aria-label'?: string }>)
      : null;
  const props = one?.props ?? {};
  /// A caption names the control it sits over, but only when there is exactly one and `for` can
  /// legally reach it; anything else (a row of checkboxes, a value with a Copy button) is left as it
  /// is rather than handed a `for` that points at nothing.
  const names = one !== null && FOR_ATTR.has(one.type);
  const aria = one !== null && ARIA_LABEL.has(one.type) && props['aria-label'] === undefined;
  const target = props.id ?? id;
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={names ? target : undefined}>{label}</Label>
      {names
        ? cloneElement(one, { id: target })
        : aria
          ? cloneElement(one, { 'aria-label': label })
          : children}
      {hint ? <p className="text-label text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
