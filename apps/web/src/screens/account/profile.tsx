import { useContext, useState } from 'react';
import { api, type Me, useSend } from '@/api';
import { Mail, UserRound } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { InputRow, ValueRow } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

/** A one-word name is a name: only the first name must be there. */
export function canSave(me: Me, next: { firstName: string; lastName: string }, busy: boolean) {
  const changed = next.firstName !== me.firstName || next.lastName !== me.lastName;
  return !busy && changed && !!next.firstName.trim();
}

export function ProfileSection({ me, refresh }: AccountProps) {
  // Inside the Settings window the rows run edge to edge, so the buttons under them do too.
  const flat = useContext(FlatHost);
  const { send, busy, error } = useSend();
  const [firstName, setFirstName] = useState(me.firstName);
  const [lastName, setLastName] = useState(me.lastName);
  const ready = canSave(me, { firstName, lastName }, busy);

  async function save() {
    const done = await send(
      () => api.put('/auth/profile', { firstName, lastName }),
      m.account_receipt_profile_saved(),
    );
    if (done) refresh();
  }

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void save();
      }}
    >
      <InputRow
        icon={UserRound}
        label={m.account_field_first_name()}
        autoComplete="given-name"
        maxLength={100}
        value={firstName}
        onChange={(e) => setFirstName(e.currentTarget.value)}
      />
      <InputRow
        icon={UserRound}
        label={m.account_field_last_name()}
        autoComplete="family-name"
        maxLength={100}
        value={lastName}
        onChange={(e) => setLastName(e.currentTarget.value)}
      />
      <ValueRow icon={Mail} label={m.common_term_email()} value={me.email} />
      <div className={cn('flex items-center justify-end gap-3 py-2', !flat && 'px-4')}>
        <Problem error={error} />
        <Button type="submit" variant="accent" size="sm" disabled={!ready}>
          {m.common_button_save()}
        </Button>
      </div>
    </form>
  );
}
