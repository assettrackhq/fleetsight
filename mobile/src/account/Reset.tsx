// The other end of a reset letter: its token and the new password. A used or expired token is
// refused in the install's own words, and either way the way back is the existing sign-in.
import { router } from 'expo-router';
import { useState } from 'react';
import { resetPassword } from '@/api/account';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { Button, Field, Group, Page, Refusal, Txt } from '@/ui';

export default function Reset({ initialToken = '' }: { initialToken?: string }) {
  const { base } = useSession();
  const [token, setToken] = useState(initialToken);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const ready = token.trim().length > 0 && password.length >= 12;

  const submit = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setRefusal(null);
    try {
      await resetPassword(base, token.trim(), password);
      // Both are secrets and the token is spent: neither stays on screen once it was sent.
      setToken('');
      setPassword('');
      feel.done();
      router.replace(to('signIn'));
    } catch (reason) {
      // An expired or used link cannot work again, so both fields clear for a fresh try.
      setToken('');
      setPassword('');
      feel.refused();
      setRefusal(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <Group
        title="Set a new password"
        note="A new password needs at least 12 characters. Resetting it ends every session of the account."
      >
        <Field
          label="Reset token"
          value={token}
          onChangeText={setToken}
          secure
          placeholder="Paste the code from the letter"
        />
        <Field
          label="New password"
          value={password}
          onChangeText={setPassword}
          secure
          fill="newPassword"
          returnKey="go"
          onSubmitEditing={() => void submit()}
        />
      </Group>
      <Txt face="footnote" tone="muted" style={{ marginHorizontal: GUTTER }}>
        A link can be used once and expires after a while. An expired or already used link is
        refused; ask for a new letter to get a working one.
      </Txt>
      <Refusal inset>{refusal}</Refusal>
      <Button
        label="Set new password"
        onPress={() => void submit()}
        busy={busy}
        disabled={!ready}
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
