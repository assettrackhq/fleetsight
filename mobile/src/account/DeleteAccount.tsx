import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '@/api/session';
import { SPACE } from '@/theme';
import { ask, Button, Txt } from '@/ui';
import { ActionError, CredentialFields, credentialFailure } from './credentials';

export function DeleteAccount() {
  const { me, deleteAccount } = useSession();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asksCode = me?.twoFactor ?? false;
  const cancel = () => {
    if (busy) return;
    setOpen(false);
    setPassword('');
    setCode('');
    setError('');
  };

  const remove = async () => {
    if (!password || (asksCode && !/^\d{6}$/.test(code))) return;
    setBusy(true);
    setError('');
    try {
      await deleteAccount({ password, ...(asksCode ? { code } : {}) });
      // The accepted response has cleared this account's identity; its parent switches to sign-in.
    } catch (reason) {
      // In particular a wrong credential 401 is not a session-expired 401: this account remains.
      setError(
        credentialFailure(reason, 'The account was not deleted. Check your password and code.') ??
          '',
      );
    } finally {
      setBusy(false);
      setPassword('');
      setCode('');
    }
  };

  return (
    <View style={styles.section}>
      <Txt face="title2" heading>
        Delete account
      </Txt>
      <Txt>
        Deleting your account permanently removes your sign-in, personal settings, and every
        session. You lose access to the install. This cannot be undone.
      </Txt>
      {!open ? (
        <Button label="Delete account" kind="danger" onPress={() => setOpen(true)} />
      ) : (
        <View style={styles.form}>
          <CredentialFields
            password={password}
            onPassword={setPassword}
            code={asksCode ? code : undefined}
            onCode={setCode}
            codeRequired={asksCode}
            passwordRequired
          />
          <Button
            label="Delete my account"
            kind="danger"
            busy={busy}
            disabled={!password || (asksCode && code.length !== 6) || busy}
            onPress={() =>
              ask(
                'Permanently delete your account?',
                [{ label: 'Delete permanently', destructive: true }],
                (at) => {
                  if (at === 0) void remove();
                },
                'This cannot be undone. Your sessions and personal settings will be removed.',
              )
            }
          />
          <Button label="Cancel" kind="plain" disabled={busy} onPress={cancel} />
        </View>
      )}
      <ActionError error={error} />
    </View>
  );
}

const styles = StyleSheet.create({ section: { gap: SPACE.md }, form: { gap: SPACE.md } });
