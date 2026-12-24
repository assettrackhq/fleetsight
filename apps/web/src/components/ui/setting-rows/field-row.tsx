// A free-text field in a form row: drafts while typing, keeps its own text as typed, and has an
// optional unit shown quietly beside the input.

import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Input } from '../field';
import { CONTROL_W, Head, type Icon, useRowClass } from './row';

/** The text a commit keeps: trimmed, unrepeated, and never blank unless the field allows one. */
export function commitField(text: string, stored: string, blank: boolean): string | null {
  const next = text.trim();
  if (next === stored) return null;
  if (!next && !blank) return null;
  return next;
}

/**
 * Free text in the row itself, kept on Enter or when the field leaves focus; Escape restores the
 * stored value, and a blank value reverts unless the field allows one. A commit answered false
 * also restores the stored value.
 */
export function FieldRow({
  icon,
  label,
  value,
  onCommit,
  blank,
  placeholder,
  disabled,
  mono,
  unit,
  type,
  inputMode,
  maxLength,
  autoComplete,
  autoFocus,
  onInput,
  onEnter,
}: {
  icon: Icon;
  label: string;
  value: string;
  /** Called with the trimmed value; answering false, or a promise of false, restores the stored one. */
  onCommit: (value: string) => unknown;
  /** Whether a blank value may be kept; otherwise it reverts to the stored one. */
  blank?: boolean;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  /** A unit shown quietly beside the input and read as its description. */
  unit?: string;
  type?: 'text' | 'email' | 'password';
  inputMode?: 'decimal';
  maxLength?: number;
  autoComplete?: string;
  /** Focus starts in the field on mount, for a new item's form. */
  autoFocus?: boolean;
  /** Every keystroke as typed, for a form that enables its button before the field is left. */
  onInput?: (text: string) => void;
  /** Enter keeps the value and runs the form's own action. */
  onEnter?: () => void;
}) {
  const id = useId();
  const unitId = useId();
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  const stored = useRef(value);
  const shown = useRef(value);
  const last = useRef(value);
  const pending = useRef(false);
  shown.current = text;
  // Keeps the typed text while the field has focus, even when its draft rewrites a derived value
  // (addresses joined, numbers formatted); a value changed meanwhile is reconciled on leaving.
  useEffect(() => {
    if (focused) {
      if (value !== last.current) pending.current = true;
      return;
    }
    if (!pending.current && value === last.current) return;
    pending.current = false;
    last.current = value;
    const current = shown.current;
    if (value.trim() === current.trim() && value !== current) {
      stored.current = value;
      return;
    }
    stored.current = value;
    if (value !== current) setText(value);
  }, [focused, value]);
  const commit = () => {
    const next = commitField(text, stored.current, blank === true);
    if (next === null) {
      setText(stored.current);
      return;
    }
    const before = stored.current;
    stored.current = next;
    setText(next);
    const fail = () => {
      if (stored.current !== next) return;
      stored.current = before;
      if (shown.current === next) setText(before);
    };
    const done = onCommit(next);
    if (done instanceof Promise) void done.then((ok: unknown) => ok === false && fail(), fail);
    else if (done === false) fail();
  };
  return (
    <label htmlFor={id} className={useRowClass(false)}>
      <Head icon={icon} label={label} />
      <span className={cn('ml-auto flex min-w-0 max-w-full items-center gap-1.5', CONTROL_W)}>
        <Input
          id={id}
          aria-label={label}
          aria-describedby={unit ? unitId : undefined}
          type={type}
          inputMode={inputMode}
          maxLength={maxLength}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          disabled={disabled}
          placeholder={placeholder}
          value={text}
          className={cn('min-w-0 flex-1', mono && 'font-mono text-label')}
          onChange={(e) => {
            setText(e.currentTarget.value);
            onInput?.(e.currentTarget.value);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
              onEnter?.();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setText(stored.current);
              onInput?.(stored.current);
            }
          }}
        />
        {unit ? (
          <span id={unitId} className="shrink-0 text-label text-muted-foreground">
            {unit}
          </span>
        ) : null}
      </span>
    </label>
  );
}
