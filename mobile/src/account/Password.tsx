// Changing a password proves the old one. A wrong password is a refusal on this form, never the
// end of the session: the secret fields clear so the next try starts clean and nothing else moves.
import { useState } from 'react';
import { useAccountWrite } from '@/api/account';
import { feel } from '@/lib/feel';
import { GUTTER } from '@/theme';
import { Button, Field, Group, Page, Refusal, Txt } from '@/ui';

export default function Password() {
  const save = useAccountWrite('post', '/v1/auth/password');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const ready = current.length > 0 && next.length >= 12;

  const submit = async () => {
    setDone(false);
    const saved = await save.send({ body: { current, next } });
    // Both fields are secrets: they are cleared whatever the answer, and nothing else is.
    setCurrent('');
    setNext('');
    if (saved === null) return feel.refused();
    feel.done();
    setDone(true);
  };

  return (
    <Page>
      <Group title="Change password" note="Changing it ends every other session of yours.">
        <Field
          label="Current password"
          value={current}
          onChangeText={setCurrent}
          secure
          fill="password"
        />
        <Field
          label="New password"
          value={next}
          onChangeText={setNext}
          secure
          fill="newPassword"
          onSubmitEditing={() => void submit()}
        />
      </Group>
      <Txt face="footnote" tone="muted" style={{ marginHorizontal: GUTTER }}>
        A new password needs at least 12 characters. Every other session ends when it is saved; this
        phone stays signed in.
      </Txt>
      <Refusal inset>{save.error}</Refusal>
      {done ? (
        <Txt face="subhead" tone="success" style={{ marginHorizontal: GUTTER }}>
          Password changed. Every other session has been signed out.
        </Txt>
      ) : null}
      <Button
        label="Change password"
        onPress={() => void submit()}
        busy={save.busy}
        disabled={!ready}
        style={{ marginHorizontal: GUTTER }}
      />
    </Page>
  );
}
