// The rows that hold a value of their own rather than a pick: free text, a value to read or copy,
// and a row that does one thing when clicked.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ChevronRight } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { CopyMark, useCopy } from '../copy';
import { Input } from '../field';
import { Problem } from '../notice';
import { DialogRow, TextDialog } from './edit-dialog';
import { CONTROL_W, Head, type Icon, useRowClass } from './row';

/** Free text, edited in a dialog and kept on Save; every other way out leaves it as it was. */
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
  autoComplete,
  blank = true,
  validate,
  format,
  unit,
  autoFocus,
}: {
  icon: Icon;
  label: string;
  value: string;
  /** Called with the trimmed value; answering false, a message or a rejected promise keeps the dialog up. */
  onChange: (value: string) => unknown;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  type?: 'text' | 'email';
  /** The keyboard a touch screen shows: `decimal` for a number that may take a decimal comma. */
  inputMode?: 'decimal';
  maxLength?: number;
  autoComplete?: string;
  /** Whether the field may be saved empty; a row that needs a value disables Save on blank. */
  blank?: boolean;
  /** Why the typed value cannot be saved, or null while it can. */
  validate?: (text: string) => string | null;
  /** The row's value in words, where the field holds a different form (a number with its unit). */
  format?: (value: string) => string;
  /** A unit shown quietly beside the field and read as its description. */
  unit?: string;
  /** Focus the row's trigger when it mounts. */
  autoFocus?: boolean;
}) {
  return (
    <DialogRow
      icon={icon}
      label={label}
      disabled={disabled}
      autoFocus={autoFocus}
      value={
        <span className={cn(mono && 'font-mono text-label')}>{format ? format(value) : value}</span>
      }
    >
      {(close) => (
        <TextDialog
          label={label}
          value={value}
          onChange={onChange}
          close={close}
          placeholder={placeholder}
          mono={mono}
          type={type}
          inputMode={inputMode}
          maxLength={maxLength}
          autoComplete={autoComplete}
          blank={blank}
          validate={validate}
          unit={unit}
        />
      )}
    </DialogRow>
  );
}

/** The editor a draft form's menu holds where a typed word also takes a tone; kept as the menu closes, Escape drops the edit. */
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
