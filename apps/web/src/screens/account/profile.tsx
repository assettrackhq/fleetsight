import { useRef, useState } from 'react';
import { api, type Me, useSend } from '@/api';
import { Mail, UserRound } from '@/components/icons';
import { Problem } from '@/components/ui/notice';
import { FieldRow, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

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
  const { send, error } = useSend();
  const [names, setNames] = useState<Names>({
    firstName: me.firstName,
    lastName: me.lastName,
  });
  const latest = useRef(names);
  // What the server last stored: a failed write returns here, never to an unsaved edit.
  const stored = useRef(names);
  const writes = useRef<Promise<void>>(Promise.resolve());

  function show(next: Names) {
    latest.current = next;
    setNames(next);
  }

  function change(field: NameField, raw: string) {
    const next = nextProfile(latest.current, field, raw);
    if (!next) return;
    show(next);
    writes.current = writes.current.then(async () => {
      const saved = await send(() => api.put<Me>('/auth/profile', next), m.common_receipt_saved());
      const still = latest.current;
      if (!saved) {
        if (still.firstName === next.firstName && still.lastName === next.lastName)
          show(stored.current);
        return;
      }
      stored.current = { firstName: saved.firstName, lastName: saved.lastName };
      if (still.firstName === next.firstName && still.lastName === next.lastName)
        show(stored.current);
      refresh();
    });
  }

  return (
    <>
      <FieldRow
        icon={UserRound}
        label={m.account_field_first_name()}
        autoComplete="given-name"
        maxLength={100}
        value={names.firstName}
        onCommit={(value) => change('firstName', value)}
      />
      <FieldRow
        icon={UserRound}
        label={m.account_field_last_name()}
        autoComplete="family-name"
        maxLength={100}
        blank
        value={names.lastName}
        onCommit={(value) => change('lastName', value)}
      />
      <ValueRow icon={Mail} label={m.common_term_email()} value={me.email} />
      <Problem error={error} />
    </>
  );
}
