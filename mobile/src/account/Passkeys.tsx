import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Passkey } from '@/api/schema';
import { useSession } from '@/api/session';
import { dateTime } from '@/lib/format';
import { SPACE } from '@/theme';
import { ask, Busy, Button, ListRow, Txt } from '@/ui';
import { ActionError, CredentialFields, credentialFailure, credentialRequest } from './credentials';

const SIGN_OUT_NOTE =
  'Removing a passkey signs you out of your other sessions. You stay signed in on this phone.';

export function Passkeys() {
  const { base } = useSession();
  const result = useLoad('/v1/auth/passkeys');
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [error, setError] = useState('');
  const cancel = () => {
    if (busy) return;
    setRemoving(null);
    setPassword('');
    setCode('');
  };

  const remove = async () => {
    if (active.current || !removing || (!password && !code)) return;
    active.current = true;
    setBusy(true);
    setError('');
    try {
      await credentialRequest(base, 'post', '/v1/auth/passkeys/{id}/remove', {
        params: { id: removing.id },
        body: { ...(password ? { password } : {}), ...(code ? { code } : {}) },
      });
      setRemoving(null);
      result.reload();
    } catch (reason) {
      setError(
        credentialFailure(
          reason,
          'The passkey was not removed. Check your password or code.',
          'The passkey was not removed. Refresh its list and try again.',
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
        Passkeys
      </Txt>
      {result.loading ? <Busy label="Loading passkeys" /> : null}
      <ActionError error={result.error ?? ''} />
      {result.error ? <Button label="Try loading passkeys again" onPress={result.reload} /> : null}
      {result.data?.passkeys.length === 0 ? <Txt>No passkeys are registered.</Txt> : null}
      {result.data?.passkeys.map((passkey) => (
        <View key={passkey.id} style={styles.row}>
          <ListRow
            title={passkey.name}
            subtitle={`Created ${dateTime(passkey.createdAt)} · Last used ${passkey.lastUsedAt ? dateTime(passkey.lastUsedAt) : 'never'}`}
            chevron={false}
            untruncated
          />
          <Button
            label={`Remove ${passkey.name}`}
            kind="danger"
            onPress={() => {
              setError('');
              setRemoving(passkey);
            }}
          />
        </View>
      ))}
      {removing ? (
        <View style={styles.form} accessibilityLabel={`Remove ${removing.name}`}>
          <Txt face="headline">Remove {removing.name}?</Txt>
          <Txt>
            Enter your password or a current authenticator code. Backup codes work only when signing
            in.
          </Txt>
          <CredentialFields
            password={password}
            onPassword={setPassword}
            code={code}
            onCode={setCode}
          />
          <Button
            label="Remove passkey"
            kind="danger"
            disabled={(!password && !code) || busy}
            busy={busy}
            onPress={() =>
              ask(
                'Remove this passkey?',
                [{ label: 'Remove passkey', destructive: true }],
                (at) => {
                  if (at === 0) void remove();
                },
                SIGN_OUT_NOTE,
              )
            }
          />
          <Button label="Cancel" kind="plain" disabled={busy} onPress={cancel} />
        </View>
      ) : null}
      <ActionError error={error} />
      <Txt>{SIGN_OUT_NOTE}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  row: { gap: SPACE.xs },
  form: { gap: SPACE.md },
});
