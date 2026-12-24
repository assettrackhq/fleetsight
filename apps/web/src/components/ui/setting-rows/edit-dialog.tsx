// A setting row that edits in a dialog: the row is the trigger, the dialog owns the draft, and
// Cancel, Escape, the close button and a click outside all leave the stored value alone.

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { say } from '@/api';
import { ChevronRight } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Button } from '../button';
import { Input } from '../field';
import { Modal } from '../modal';
import { Problem } from '../notice';
import { CONTROL_W, Head, type Icon, useRowClass } from './row';

/** The trigger row, opening `children` only while the dialog is up. */
export function DialogRow({
  icon,
  label,
  value,
  disabled,
  autoFocus,
  children,
}: {
  icon: Icon;
  label: string;
  value: ReactNode;
  disabled?: boolean;
  autoFocus?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const returned = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    returned.current = true;
    setOpen(false);
  };
  useEffect(() => {
    if (open || !returned.current) return;
    returned.current = false;
    trigger.current?.focus();
  }, [open]);
  useEffect(() => {
    if (autoFocus) trigger.current?.focus();
  }, [autoFocus]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(useRowClass(!disabled), 'disabled:opacity-50')}
      >
        <Head icon={icon} label={label} />
        <span className={cn(CONTROL_W, 'ml-auto flex items-center justify-end gap-2')}>
          <span className="min-w-0 truncate text-muted-foreground">{value}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </span>
      </button>
      {open ? children(close) : null}
    </>
  );
}

function stopped(result: unknown): string | null {
  if (result === false) return m.common_error_save();
  if (typeof result === 'string' && result) return result;
  if (result instanceof Error) return result.message || m.common_error_save();
  return null;
}

/**
 * The shared dialog form: Save stays off until `ready`, and an answer of false, a message or a
 * rejected promise keeps the dialog open with the draft and says what failed.
 */
export function EditDialog({
  title,
  onClose,
  onSave,
  ready,
  children,
}: {
  title: string;
  onClose: () => void;
  onSave: () => unknown;
  /** False while the draft is unchanged or invalid. */
  ready: boolean;
  children: ReactNode;
}) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // It can be closed while its save is on the way, and its row opened again: an answer that comes
  // after that leaves the new dialog alone, and a refusal is said where it can still be seen.
  const settle = (result: unknown) => {
    const failed = stopped(result);
    if (!here.current) {
      if (failed !== null)
        say(m.common_receipt_not_saved({ name: title, reason: failed }), { failed: true });
      return;
    }
    setBusy(false);
    if (failed !== null) setError(failed);
    else onClose();
  };
  const save = () => {
    if (!ready || busy) return;
    setError(null);
    let result: unknown;
    try {
      result = onSave();
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : m.common_error_save());
      return;
    }
    if (result instanceof Promise) {
      setBusy(true);
      result.then(settle, (failed: unknown) => settle(failed instanceof Error ? failed : false));
    } else {
      settle(result);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button type="submit" form={formId} variant="accent" disabled={!ready || busy}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {children}
        <Problem error={error} />
      </form>
    </Modal>
  );
}

export function TextDialog({
  label,
  value,
  onChange,
  close,
  placeholder,
  mono,
  type,
  inputMode,
  maxLength,
  autoComplete,
  blank,
  validate,
  unit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => unknown;
  close: () => void;
  placeholder?: string;
  mono?: boolean;
  type?: 'text' | 'email' | 'password';
  inputMode?: 'decimal';
  maxLength?: number;
  autoComplete?: string;
  blank: boolean;
  validate?: (text: string) => string | null;
  unit?: string;
}) {
  const [text, setText] = useState(value);
  const unitId = useId();
  const next = text.trim();
  const changed = next !== value;
  const refused = validate?.(next) ?? null;
  const ready = changed && (blank || next !== '') && refused === null;
  return (
    <EditDialog title={label} onClose={close} ready={ready} onSave={() => onChange(next)}>
      <span className="flex items-center gap-1.5">
        <Input
          aria-label={label}
          aria-describedby={unit ? unitId : undefined}
          autoFocus
          data-select=""
          type={type}
          inputMode={inputMode}
          maxLength={maxLength}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={text}
          className={cn('min-w-0 flex-1', mono && 'font-mono text-label')}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        {unit ? (
          <span id={unitId} className="shrink-0 text-label text-muted-foreground">
            {unit}
          </span>
        ) : null}
      </span>
      {refused !== null && changed ? <Problem error={refused} /> : null}
    </EditDialog>
  );
}
