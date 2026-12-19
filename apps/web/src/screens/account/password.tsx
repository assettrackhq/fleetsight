import { PASSWORD_MIN } from '@fleetsight/contract';
import { useContext, useState } from 'react';
import { api, useSend } from '@/api';
import { KeyRound, Lock } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { InputRow } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function passwordProblem(next: string, confirm: string): string | null {
  if (next.length < PASSWORD_MIN) return m.signin_text_password_length({ count: PASSWORD_MIN });
  return next === confirm ? null : m.account_error_passwords_differ();
}

export function PasswordSection(_: AccountProps) {
  // Inside the Settings window the rows run edge to edge, so the buttons under them do too.
  const flat = useContext(FlatHost);
  const { send, busy, error } = useSend();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const problem = passwordProblem(next, confirm);

  async function update() {
    const done = await send(
      () => api.post('/auth/password', { current, next }),
      m.account_receipt_password_updated(),
    );
    if (!done) return;
    setCurrent('');
    setNext('');
    setConfirm('');
  }

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && current && !problem) void update();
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
      <div className={cn('flex items-center justify-end gap-3 py-2', !flat && 'px-4')}>
        {/* Says why the button waits, once there is a pair to compare. */}
        {confirm && problem ? <p className="text-label text-muted-foreground">{problem}</p> : null}
        <Problem error={error} />
        <Button type="submit" variant="accent" size="sm" disabled={busy || !current || !!problem}>
          {m.account_button_update_password()}
        </Button>
      </div>
    </form>
  );
}
