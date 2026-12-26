import { usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '@/api/session';
import { SPACE } from '@/theme';
import { ask, Button, Txt } from '@/ui';
import { ActionError, CredentialFields, credentialFailure } from './credentials';

export function DeleteAccount() {
  const { me, deleteAccount, cleanupPending, retryDeletion } = useSession();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [error, setError] = useState('');
  const asksCode = me?.twoFactor ?? false;
  // Accepted deletion must remain navigable so local cleanup can be retried.
  usePreventRemove(busy && !cleanupPending, () => {
    setError(
      'Wait for account deletion and local cleanup to finish before leaving Account security.',
    );
  });
  const cancel = () => {
    if (busy) return;
    setOpen(false);
    setPassword('');
    setCode('');
    setError('');
  };

  const recover = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await retryDeletion();
    } catch (reason) {
      setError(
        `Local cleanup is still unfinished. Keep the app unlocked and retry before signing in. ${String(reason)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (active.current || !password || (asksCode && !/^\d{6}$/.test(code))) return;
    active.current = true;
    setBusy(true);
    setError('');
    try {
      await deleteAccount({ password, ...(asksCode ? { code } : {}) });
      // The accepted response has cleared this account's identity; its parent switches to sign-in.
    } catch (reason) {
      setError(
        credentialFailure(
          reason,
          'The account was not deleted. Check your password and code.',
          'The install did not delete the account. If you are the organisation’s last owner, appoint another owner first.',
        ) ?? '',
      );
    } finally {
      active.current = false;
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
      {cleanupPending ? (
        <View style={styles.form}>
          <Txt>
            Your account was deleted. Finish clearing its saved session and local files before
            another sign-in. No password or code is needed to retry cleanup.
          </Txt>
          <Button label="Retry local cleanup" busy={busy} onPress={() => void recover()} />
        </View>
      ) : !open ? (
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
