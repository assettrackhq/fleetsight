// The rows that hold a value of their own rather than a pick: free text, a value to read or copy,
// and a row that does one thing when clicked.

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ChevronRight } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { CopyMark, useCopy } from '../copy';
import { Input } from '../field';
import { Problem } from '../notice';
import { CONTROL_W, Head, type Icon, MenuRow, useRowClass } from './base';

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
  const [text, setText] = useState(value);
  const stored = useRef(value);
  const shown = useRef(value);
  shown.current = text;
  useEffect(() => {
    stored.current = value;
    setText(value);
  }, [value]);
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
      <Input
        id={id}
        type={type}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        className={cn('ml-auto', CONTROL_W, mono && 'font-mono text-label')}
        onChange={(e) => {
          setText(e.currentTarget.value);
          onInput?.(e.currentTarget.value);
        }}
        onBlur={commit}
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
          }
        }}
      />
    </label>
  );
}

/** Free text, edited in the row's menu and kept when the menu closes; Escape drops the edit. */
export function TextRow({
  icon,
  label,
  value,
  onChange,
  placeholder,
  disabled,
  mono,
  type,
  inputMode,
  maxLength,
}: {
  icon: Icon;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  type?: 'text' | 'email';
  /** The keyboard a touch screen shows: `decimal` for a number that may take a decimal comma. */
  inputMode?: 'decimal';
  maxLength?: number;
}) {
  return (
    <MenuRow
      icon={icon}
      label={label}
      disabled={disabled}
      value={<span className={cn(mono && 'font-mono text-label')}>{value}</span>}
      className="w-72 p-2"
      look="editor"
    >
      {(close) => (
        <TextEdit
          label={label}
          value={value}
          onChange={onChange}
          close={close}
          placeholder={placeholder}
          mono={mono}
          type={type}
          inputMode={inputMode}
          maxLength={maxLength}
        />
      )}
    </MenuRow>
  );
}

/** The editor a TextRow opens, for a row whose menu holds more than the text. */
export function TextEdit({
  label,
  value,
  onChange,
  close,
  placeholder,
  mono,
  type,
  inputMode,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  close: () => void;
  placeholder?: string;
  mono?: boolean;
  type?: 'text' | 'email';
  inputMode?: 'decimal';
  maxLength?: number;
}) {
  const [text, setText] = useState(value);
  const shown = useRef(value);
  // The menu unmounts on any way out (Enter, a click outside), so the edit is kept on the way out.
  const edit = useRef({ text: value as string | null, value, onChange });
  edit.current = { text: edit.current.text === null ? null : text, value, onChange };
  useEffect(() => {
    if (shown.current === value) return;
    const untouched = edit.current.text === shown.current;
    shown.current = value;
    if (untouched) {
      edit.current.text = value;
      setText(value);
    }
  }, [value]);
  useEffect(() => {
    // The menu shuts on Escape from a listener of its own on the document, before the field hears
    // it, so the drop is caught on the window first.
    const drop = (e: KeyboardEvent) => {
      if (e.key === 'Escape') edit.current.text = null;
    };
    window.addEventListener('keydown', drop, true);
    return () => {
      window.removeEventListener('keydown', drop, true);
      const { text: next, value: was, onChange: keep } = edit.current;
      if (next !== null && next !== was && next.trim() !== was) keep(next.trim());
    };
  }, []);
  return (
    <Input
      aria-label={label}
      type={type}
      inputMode={inputMode}
      maxLength={maxLength}
      autoFocus
      value={text}
      placeholder={placeholder}
      className={cn(mono && 'font-mono text-label')}
      onChange={(e) => setText(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') close();
      }}
    />
  );
}

/**
 * A value to read, not change: no chevron. With `copy` a click puts it on the clipboard. `action` is a
 * button at the end of the row, for a value that is changed somewhere else.
 */
export function ValueRow({
  icon,
  label,
  value,
  copy,
  action,
}: {
  icon: Icon;
  label: string;
  value: ReactNode;
} & ({ copy?: undefined; action?: ReactNode } | { copy: string; action?: undefined })) {
  const [copied, copyNow, copyError] = useCopy();
  const row = useRowClass(copy !== undefined);
  if (copy === undefined)
    return (
      <div className={row}>
        <Head icon={icon} label={label} />
        <span className="ml-auto min-w-0 truncate text-muted-foreground">{value}</span>
        {action}
      </div>
    );
  return (
    <>
      <button
        type="button"
        title={m.common_button_copy()}
        data-copied={copied || undefined}
        className={cn(row, 'group/copy cursor-copy')}
        onClick={() => void copyNow(copy)}
      >
        <Head icon={icon} label={label} />
        <span className="ml-auto min-w-0 truncate text-muted-foreground">{value}</span>
        <CopyMark copied={copied} className="size-3.5 text-muted-foreground" />
      </button>
      {copyError ? (
        <div className="px-4 py-1">
          <Problem error={copyError} />
        </div>
      ) : null}
    </>
  );
}

/** One thing done on a click, such as turning two-step off; the value says how it stands now. */
export function ActionRow({
  icon,
  label,
  value,
  onClick,
  disabled,
  danger,
}: {
  icon: Icon;
  label: string;
  value?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const row = useRowClass();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(row, 'disabled:text-muted-foreground', danger && 'text-danger')}
    >
      <Head icon={icon} label={label} />
      <span className={cn(CONTROL_W, 'ml-auto flex items-center justify-end gap-2')}>
        <span className="min-w-0 truncate text-muted-foreground">{value}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </span>
    </button>
  );
}
