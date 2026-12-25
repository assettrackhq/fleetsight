// A forgotten password starts with an address. The install answers the same words whether or not
// that address signs in anywhere, and the reset itself is finished on the next screen.
import { router } from 'expo-router';
import { useState } from 'react';
import { requestResetLetter } from '@/api/account';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { Button, Field, Group, Page, Refusal, Txt } from '@/ui';

export default function Forgot() {
  const { base } = useSession();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const submit = async () => {
    if (busy || email.trim().length === 0) return;
    setBusy(true);
    setSent(false);
    setRefusal(null);
    try {
      await requestResetLetter(base, email.trim());
      feel.done();
      setSent(true);
    } catch (reason) {
      feel.refused();
      setRefusal(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <Group
        title="Forgot password"
        note="If that address signs in to this install, a reset letter is on its way. The answer is the same whether or not it does."
      >
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboard="email-address"
          placeholder="you@example.com"
          fill="username"
          returnKey="go"
          onSubmitEditing={() => void submit()}
        />
      </Group>
      {sent ? (
        <Txt face="subhead" tone="success" style={{ marginHorizontal: GUTTER }}>
          If that address signs in to this install, a reset letter is on its way. Open the link in
          the letter to choose a new password.
        </Txt>
      ) : null}
      <Refusal inset>{refusal}</Refusal>
      <Button
        label="Send reset letter"
        onPress={() => void submit()}
        busy={busy}
        disabled={email.trim().length === 0}
        style={{ marginHorizontal: GUTTER }}
      />
      <Button
        label="I have a reset code"
        kind="plain"
        onPress={() => router.push(to('reset', { token: '' }))}
        style={{ marginHorizontal: GUTTER }}
      />
      <Button
        label="Back to sign in"
        kind="plain"
        onPress={() => router.replace(to('signIn'))}
        style={{ marginHorizontal: GUTTER }}
      />
    </Page>
  );
}
