import { useState } from 'react';
import { api, type Me, useSend } from '@/api';
import { UserRound } from '@/components/icons';
import { TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';
import { EmailRow } from './email';

type Names = { firstName: string; lastName: string };
type NameField = keyof Names;

/** The pair the server stores, or null when the edit changes nothing or blanks the first name. */
export function nextProfile(current: Names, field: NameField, raw: string): Names | null {
  const next = { ...current, [field]: raw.trim() };
  if (!next.firstName) return null;
  if (next.firstName === current.firstName && next.lastName === current.lastName) return null;
  return next;
}

export function ProfileSection({ me, refresh }: AccountProps) {
  const { ask } = useSend();
  const [names, setNames] = useState<Names>({
    firstName: me.firstName,
    lastName: me.lastName,
  });

  async function change(field: NameField, raw: string): Promise<boolean> {
    const next = nextProfile(names, field, raw);
    if (!next) return false;
    const saved = await ask(() => api.put<Me>('/auth/profile', next), m.common_receipt_saved());
    setNames({ firstName: saved.firstName, lastName: saved.lastName });
    refresh();
    return true;
  }

  return (
    <>
      <TextRow
        icon={UserRound}
        label={m.account_field_first_name()}
        autoComplete="given-name"
        maxLength={100}
        blank={false}
        value={names.firstName}
        onChange={(value) => change('firstName', value)}
      />
      <TextRow
        icon={UserRound}
        label={m.account_field_last_name()}
        autoComplete="family-name"
        maxLength={100}
        blank
        value={names.lastName}
        onChange={(value) => change('lastName', value)}
      />
      <EmailRow me={me} />
    </>
  );
}
