// The question before a command leaves: what, to whom, with which values. A position request asks
// too, and focus starts on Cancel, so neither Enter nor a second tap sends anything by itself.
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function CommandCheck({
  title,
  text,
  values,
  verb,
  busy,
  error,
  onSend,
  onClose,
  children,
}: {
  title: string;
  /** What the command does. */
  text?: string;
  /** What it carries, as the device will get it. */
  values?: string;
  /** Send, or Queue where the device is not there to take it. */
  verb: string;
  busy: boolean;
  error: string | null;
  onSend: () => void;
  onClose: () => void;
  /** What else to know first, such as that the unit is offline. */
  children?: ReactNode;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            {m.common_button_cancel()}
          </Button>
          <Button variant="primary" onClick={onSend} disabled={busy}>
            {busy ? m.common_badge_working() : verb}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 text-body text-muted-foreground">
        {text ? <p>{text}</p> : null}
        {values ? (
          <pre className="whitespace-pre-wrap break-all font-mono text-label text-foreground">
            {values}
          </pre>
        ) : null}
        {children}
        <Problem error={error} />
      </div>
    </Modal>
  );
}
