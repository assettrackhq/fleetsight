import { PASSWORD_MIN } from '@fleetsight/contract';
import { useState } from 'react';
import { api, useSend } from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function passwordProblem(next: string, confirm: string): string | null {
  if (next.length < PASSWORD_MIN) return m.signin_text_password_length({ count: PASSWORD_MIN });
  return next === confirm ? null : m.account_error_passwords_differ();
}

export function PasswordSection(_: AccountProps) {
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
      className="grid gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && current && !problem) void update();
      }}
    >
      <Row label={m.account_field_current_password()}>
        <Input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.currentTarget.value)}
        />
      </Row>
      <Row label={m.account_field_new_password()}>
        <Input
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.currentTarget.value)}
        />
      </Row>
      <Row
        label={m.account_field_confirm_password()}
        hint={confirm && problem ? problem : undefined}
      >
        <Input
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.currentTarget.value)}
        />
      </Row>
      <Problem error={error} />
      <div>
        <Button type="submit" variant="accent" size="sm" disabled={busy || !current || !!problem}>
          {m.account_button_update_password()}
        </Button>
      </div>
    </form>
  );
}
