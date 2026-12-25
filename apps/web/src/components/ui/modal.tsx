// The one dialog, built on native <dialog>: Escape, the focus trap and the backdrop come free.
// Mounted only while open, so a form inside starts empty every time it is opened.

import { type ReactNode, useEffect, useId, useState } from 'react';
import { ArrowLeft } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Button, CloseButton } from './button';
import { Layer } from './field/shared';

export function Modal({
  open,
  onClose,
  title,
  hint,
  footer,
  wide = false,
  sheet = false,
  onBack,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  hint?: string;
  footer?: ReactNode;
  wide?: boolean;
  /** Along the bottom edge at full width, where a phone's thumb reaches it: a menu, not a form. */
  sheet?: boolean;
  /** One step up, for a sheet that steps through levels. */
  onBack?: () => void;
  children: ReactNode;
}) {
  const [node, setNode] = useState<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
      // showModal hands focus to the first control, the close button; a field marked
      // data-autofocus asks for it instead (React's autoFocus runs before the dialog opens),
      // and data-select asks for its text to be selected ready to replace.
      const first = node.querySelector<HTMLElement>('[data-autofocus]');
      first?.focus();
      if (first instanceof HTMLInputElement && first.hasAttribute('data-select')) first.select();
    }
    if (!open && node.open) node.close();
  }, [open, node]);

  if (!open) return null;

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it through onCancel below
    <dialog
      ref={setNode}
      aria-labelledby={titleId}
      // Escape fires cancel, not close: without this the dialog shuts while the prop still says open.
      onCancel={(e) => {
        e.preventDefault();
        // React carries a nested dialog's cancel up its tree: Escape closes the top dialog only.
        if (e.target === e.currentTarget) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        'fixed inset-0 m-auto w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-0 text-foreground shadow-pop',
        wide ? 'max-w-3xl' : 'max-w-lg',
        sheet && 'top-auto bottom-0 m-0 w-full max-w-none rounded-b-none border-x-0 border-b-0',
      )}
    >
      <div
        className={cn(
          'flex gap-3 border-b border-border px-4 py-3',
          hint ? 'items-start' : 'items-center',
        )}
      >
        {onBack ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={m.common_button_back()}
            title={m.common_button_back()}
          >
            <ArrowLeft className="size-4" />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-field leading-5 font-semibold">
            {title}
          </h2>
          {hint ? <p className="mt-0.5 text-label text-muted-foreground">{hint}</p> : null}
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div className={cn('max-h-[70vh] overflow-y-auto', sheet ? 'p-2' : 'px-4 py-4')}>
        <FlatHost.Provider value={false}>
          <Layer.Provider value={node}>{children}</Layer.Provider>
        </FlatHost.Provider>
      </div>
      {footer ? (
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Layer.Provider value={node}>{footer}</Layer.Provider>
        </div>
      ) : null}
    </dialog>
  );
}

/** A dialog that asks one question. The verb on the button is the thing that will happen. */
export function Confirm({
  open,
  onClose,
  onConfirm,
  title,
  body,
  verb,
  cancel,
  danger = false,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body?: string;
  verb: string;
  /** What closing it does, where that is more than calling the question off. */
  cancel?: string;
  danger?: boolean;
  busy?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {cancel ?? m.common_button_cancel()}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
            {busy ? m.common_badge_working() : verb}
          </Button>
        </>
      }
    >
      {body ? <p className="whitespace-pre-line text-body text-muted-foreground">{body}</p> : null}
    </Modal>
  );
}
