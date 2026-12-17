import { useState } from 'react';
import { api, useSend } from '@/api';
import { Mail, UserRound } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { TextRow, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function ProfileSection({ me, refresh }: AccountProps) {
  const { send, busy, error } = useSend();
  const [firstName, setFirstName] = useState(me.firstName);
  const [lastName, setLastName] = useState(me.lastName);
  const changed = firstName !== me.firstName || lastName !== me.lastName;

  async function save() {
    const done = await send(
      () => api.put('/auth/profile', { firstName, lastName }),
      m.account_receipt_profile_saved(),
    );
    if (done) refresh();
  }

  return (
    <>
      <TextRow
        icon={UserRound}
        label={m.account_field_first_name()}
        value={firstName}
        onChange={setFirstName}
        maxLength={100}
      />
      <TextRow
        icon={UserRound}
        label={m.account_field_last_name()}
        value={lastName}
        onChange={setLastName}
        maxLength={100}
      />
      <ValueRow icon={Mail} label={m.common_term_email()} value={me.email} />
      <div className="grid gap-3 p-3">
        <Problem error={error} />
        <div>
          <Button
            variant="accent"
            size="sm"
            disabled={busy || !changed || !firstName || !lastName}
            onClick={() => void save()}
          >
            {m.common_button_save()}
          </Button>
        </div>
      </div>
    </>
  );
}
