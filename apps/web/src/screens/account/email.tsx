import { useId, useState } from 'react';
import { api, type Me, useSend } from '@/api';
import { Hash, Lock, Mail } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { InputRow, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

/** The body to send, or null while the form cannot be submitted. */
export function emailChange(
  me: Pick<Me, 'email' | 'twoFactor'>,
  typed: { email: string; password: string; code: string },
) {
  const email = typed.email.trim();
  if (!email.includes('@') || email.toLowerCase() === me.email || !typed.password) return null;
  if (!me.twoFactor) return { email, password: typed.password };
  const code = typed.code.trim();
  return /^\d{6}$/.test(code) ? { email, password: typed.password, code } : null;
}

export function EmailDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const { send, busy, error } = useSend();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const change = emailChange(me, { email, password, code });
  const formId = useId();

  async function ask() {
    if (!change) return;
    if (await send(() => api.post('/auth/email', change))) setSentTo(change.email);
  }

  if (sentTo)
    return (
      <Modal
        open
        onClose={onClose}
        title={m.account_button_change_email()}
        footer={
          <Button variant="accent" size="sm" onClick={onClose}>
            {m.common_button_done()}
          </Button>
        }
      >
        <p className="text-body wrap-anywhere">
          {m.account_text_email_link_sent({ email: sentTo, current: me.email })}
        </p>
      </Modal>
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={m.account_button_change_email()}
      footer={
        // The button sits in the footer, outside the form: form= keeps Enter in a field submitting.
        <Button type="submit" form={formId} variant="accent" size="sm" disabled={busy || !change}>
          {m.signin_button_send_link()}
        </Button>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void ask();
        }}
      >
        <InputRow
          icon={Mail}
          label={m.account_field_new_email()}
          type="email"
          autoComplete="email"
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.currentTarget.value)}
        />
        <InputRow
          icon={Lock}
          label={m.account_field_current_password()}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        {me.twoFactor ? (
          <InputRow
            icon={Hash}
            label={m.account_field_authenticator_code()}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.currentTarget.value)}
          />
        ) : null}
        <Problem error={error} />
      </form>
    </Modal>
  );
}

export function EmailRow({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const ready = me.limits.mailsLinks;
  const noteId = useId();
  return (
    <>
      <ValueRow
        icon={Mail}
        label={m.common_term_email()}
        value={me.email}
        action={
          <Button
            size="sm"
            disabled={!ready}
            aria-label={m.account_button_change_email()}
            aria-describedby={ready ? undefined : noteId}
            onClick={() => setOpen(true)}
          >
            {m.account_button_change()}
          </Button>
        }
      />
      {ready ? null : (
        // Starts under the label, past the row's icon and gap.
        <p id={noteId} className="pt-1 pl-6.5 text-label text-muted-foreground">
          {m.account_text_email_needs_mail()}
        </p>
      )}
      {open ? <EmailDialog me={me} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
