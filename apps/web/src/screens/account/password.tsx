import { PASSWORD_MIN } from '@routly/contract/plain';
import { useId, useState } from 'react';
import { api, useSend } from '@/api';
import { KeyRound, Lock } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, InputRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function passwordProblem(next: string, confirm: string): string | null {
  if (next.length < PASSWORD_MIN) return m.signin_text_password_length({ count: PASSWORD_MIN });
  return next === confirm ? null : m.account_error_passwords_differ();
}

/** The pair to send, or null while the form cannot be submitted. */
export function passwordChange(current: string, next: string, confirm: string) {
  if (!current || passwordProblem(next, confirm)) return null;
  return { current, next };
}

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { send, busy, error } = useSend();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const problem = passwordProblem(next, confirm);
  const change = passwordChange(current, next, confirm);
  const formId = useId();

  async function update() {
    if (!change) return;
    const done = await send(
      () => api.post('/auth/password', change),
      m.account_receipt_password_updated(),
    );
    if (done) onClose();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={m.account_button_change_password()}
      footer={
        // The button sits in the footer, outside the form: form= keeps Enter in a field submitting.
        <Button type="submit" form={formId} variant="accent" size="sm" disabled={busy || !change}>
          {m.account_button_change_password()}
        </Button>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void update();
        }}
      >
        <InputRow
          icon={Lock}
          label={m.account_field_current_password()}
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.currentTarget.value)}
        />
        <InputRow
          icon={KeyRound}
          label={m.account_field_new_password()}
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.currentTarget.value)}
        />
        <InputRow
          icon={KeyRound}
          label={m.account_field_confirm_password()}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.currentTarget.value)}
        />
        {/* Says why the button waits, once there is a pair to compare. */}
        {confirm && problem ? <p className="text-label text-muted-foreground">{problem}</p> : null}
        <p className="text-label text-muted-foreground">{m.account_text_password_change()}</p>
        <Problem error={error} />
      </form>
    </Modal>
  );
}

export function PasswordSection(_: AccountProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActionRow
        icon={KeyRound}
        label={m.account_button_change_password()}
        onClick={() => setOpen(true)}
      />
      {open ? <PasswordDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
