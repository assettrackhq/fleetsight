import { useState } from 'react';
import { api, useSend } from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function ProfileSection({ me, refresh }: AccountProps) {
  const { send, busy, error } = useSend();
  const [firstName, setFirstName] = useState(me.firstName);
  const [lastName, setLastName] = useState(me.lastName);
  const changed = firstName !== me.firstName || lastName !== me.lastName;
  const ready = !busy && changed && !!firstName.trim() && !!lastName.trim();

  async function save() {
    const done = await send(
      () => api.put('/auth/profile', { firstName, lastName }),
      m.account_receipt_profile_saved(),
    );
    if (done) refresh();
  }

  return (
    <form
      className="grid gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void save();
      }}
    >
      <Row label={m.account_field_first_name()}>
        <Input
          autoComplete="given-name"
          maxLength={100}
          value={firstName}
          onChange={(e) => setFirstName(e.currentTarget.value)}
        />
      </Row>
      <Row label={m.account_field_last_name()}>
        <Input
          autoComplete="family-name"
          maxLength={100}
          value={lastName}
          onChange={(e) => setLastName(e.currentTarget.value)}
        />
      </Row>
      <Row label={m.common_term_email()}>
        <p className="text-body text-muted-foreground">{me.email}</p>
      </Row>
      <Problem error={error} />
      <div>
        <Button type="submit" variant="accent" size="sm" disabled={!ready}>
          {m.common_button_save()}
        </Button>
      </div>
    </form>
  );
}
