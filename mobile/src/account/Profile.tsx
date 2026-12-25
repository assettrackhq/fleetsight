// The person's own name, kept on the session the phone already holds so every screen that says
// the name says the new one without signing in again.
import { useState } from 'react';
import { useAccountWrite } from '@/api/account';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { Button, Group, Page, Refusal, RowField } from '@/ui';

export default function Profile() {
  const { me, amend } = useSession();
  const save = useAccountWrite('put', '/v1/auth/profile');
  const [firstName, setFirstName] = useState(me?.firstName ?? '');
  const [lastName, setLastName] = useState(me?.lastName ?? '');
  const back = useBack(to('more'));
  const first = firstName.trim();
  const last = lastName.trim();
  const ready = first.length >= 1 && first.length <= 100 && last.length <= 100;

  const submit = async () => {
    const saved = await save.send({ body: { firstName: first, lastName: last } });
    if (saved === null) return feel.refused();
    amend(saved);
    feel.done();
    back();
  };

  return (
    <Page>
      <Group note="First name is required. Each name is up to 100 characters.">
        <RowField
          label="First name"
          value={firstName}
          onChangeText={setFirstName}
          autoCapitalize="words"
        />
        <RowField
          label="Last name"
          value={lastName}
          onChangeText={setLastName}
          autoCapitalize="words"
        />
      </Group>
      <Refusal inset>{save.error}</Refusal>
      <Button
        label="Save name"
        onPress={() => void submit()}
        busy={save.busy}
        disabled={!ready}
        style={{ marginHorizontal: GUTTER }}
      />
    </Page>
  );
}
