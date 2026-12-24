import { useId, useState } from 'react';
import { api, useSend } from '@/api';
import { Lock, ShieldCheck, Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, InputRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

/** Both credentials are needed when the account has its second factor on; no code is sent otherwise. */
export function accountProof(twoFactor: boolean, password: string, code: string) {
  const trimmed = code.trim();
  if (!password || (twoFactor && !/^\d{6}$/.test(trimmed))) return null;
  return { password, ...(twoFactor ? { code: trimmed } : {}) };
}

export function DeleteAccountDialog({ me, onClose }: AccountProps & { onClose: () => void }) {
  const { send, busy, error } = useSend();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const proof = accountProof(me.twoFactor, password, code);
  const formId = useId();

  async function remove() {
    if (!proof) return;
    const done = await send(() => api.del('/auth/me', proof));
    // A reload drops the in-memory user, fleet and access rights with the now-deleted account.
    if (done) window.location.assign('/');
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={m.account_dialog_delete_title()}
      footer={
        <Button type="submit" form={formId} variant="danger" size="sm" disabled={busy || !proof}>
          {busy ? m.common_badge_working() : m.account_dialog_delete_confirm()}
        </Button>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void remove();
        }}
      >
        <p className="text-body text-muted-foreground">
          {m.account_dialog_delete_text({ days: 30 })}
        </p>
        <InputRow
          icon={Lock}
          label={m.common_term_password()}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
        />
        {me.twoFactor ? (
          <InputRow
            icon={ShieldCheck}
            label={m.account_field_authenticator_code()}
            type="text"
            inputMode="decimal"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
          />
        ) : null}
        <Problem error={error} />
      </form>
    </Modal>
  );
}

export function DeleteAccountSection(props: AccountProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActionRow
        icon={Trash2}
        label={m.account_button_delete_account()}
        danger
        onClick={() => setOpen(true)}
      />
      {open ? <DeleteAccountDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
