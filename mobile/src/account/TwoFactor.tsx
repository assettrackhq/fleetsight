import * as Linking from 'expo-linking';
import { usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '@/api/client';
import { useSession } from '@/api/session';
import { SPACE } from '@/theme';
import { ask, Button, Txt } from '@/ui';
import { ActionError, CredentialFields, credentialFailure, credentialRequest } from './credentials';
import { copySecret, type SetupSecret, saveBackupCodes } from './secrets';

const MANUAL = 'If no authenticator app opens, enter the secret by hand in your authenticator.';

/** Setup is a component-local promise: the session changes only after the server confirms a code. */
export function TwoFactor() {
  const { base, me, amend } = useSession();
  const [step, setStep] = useState<'idle' | 'password' | 'confirm' | 'off'>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<SetupSecret | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const enabled = me?.twoFactor ?? false;

  usePreventRemove(busy || codes !== null, ({ repeat }) => {
    if (busy) {
      setError(
        'Two-step confirmation is still being completed. Wait for the result before leaving.',
      );
      return;
    }
    ask(
      'Keep your backup codes first',
      [{ label: 'I kept my backup codes' }],
      (at) => {
        if (at !== 0) return;
        setCodes(null);
        // Expo Router retains the blocked action: clearing the guard alone would discard Back.
        repeat();
      },
      'Copy or save them, then confirm that you kept them. They will not be shown again.',
    );
  });

  const clear = () => {
    setStep('idle');
    setPassword('');
    setCode('');
    setSetup(null);
    setError('');
  };

  const start = async () => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    try {
      const answer = await credentialRequest(base, 'post', '/v1/auth/2fa/start', {
        body: { password },
      });
      setSetup(answer);
      setStep('confirm');
    } catch (reason) {
      setError(
        credentialFailure(
          reason,
          'Two-step setup could not start. Check your password and try again.',
          'Two-step is already enabled on the install. Reopen Account security to refresh its state.',
        ) ?? '',
      );
    } finally {
      active.current = false;
      setBusy(false);
      setPassword('');
    }
  };

  const confirm = async () => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    try {
      const answer = await credentialRequest(base, 'post', '/v1/auth/2fa/confirm', {
        body: { code },
      });
      // Never promise an enabled account before this accepted response has arrived.
      setCodes(answer.backupCodes);
      setStep('idle');
      setSetup(null);
      amend({ twoFactor: true });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 400) {
        clear();
        setError('That code was wrong or too late. Start again with your password.');
      } else {
        setError(
          credentialFailure(
            reason,
            'The code could not be confirmed. Try again or restart setup.',
          ) ?? '',
        );
      }
    } finally {
      active.current = false;
      setBusy(false);
      setCode('');
    }
  };

  const turnOff = async () => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    try {
      await credentialRequest(base, 'post', '/v1/auth/2fa/off', {
        body: { ...(password ? { password } : {}), ...(code ? { code } : {}) },
      });
      amend({ twoFactor: false });
      clear();
    } catch (reason) {
      setError(
        credentialFailure(
          reason,
          'Two-step verification is still on. Check your password and code.',
          'The install refused this change. Two-step is still on. Refresh and try again.',
        ) ?? '',
      );
    } finally {
      active.current = false;
      setBusy(false);
      setPassword('');
      setCode('');
    }
  };

  const save = async () => {
    if (!codes) return;
    setSaving(true);
    setError('');
    try {
      await saveBackupCodes(codes, base);
    } catch (reason) {
      setError(
        credentialFailure(reason, 'The save sheet did not complete. Copy the codes instead.') ??
          'The save sheet did not complete. Your codes remain visible: copy them or try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  const keep = () => {
    ask(
      'Did you keep your backup codes?',
      [{ label: 'Yes, I kept them' }],
      (at) => {
        if (at === 0) setCodes(null);
      },
      'They will not be shown again. You can get new codes only by turning two-step verification off and starting setup again.',
    );
  };

  return (
    <View style={styles.section}>
      <Txt face="title2" heading>
        Two-step verification
      </Txt>
      <Txt>
        {enabled
          ? 'On. Signing in asks for a code from your authenticator or a backup code.'
          : 'Off. Add an authenticator code when you sign in for another layer of account protection.'}
      </Txt>
      {step === 'idle' && !codes ? (
        <Button
          label={enabled ? 'Turn off two-step verification' : 'Turn on two-step verification'}
          kind={enabled ? 'danger' : 'primary'}
          onPress={() => {
            clear();
            setStep(enabled ? 'off' : 'password');
          }}
        />
      ) : null}
      {step === 'password' ? (
        <View style={styles.form}>
          <CredentialFields password={password} onPassword={setPassword} passwordRequired />
          <Button
            label="Start setup"
            busy={busy}
            disabled={!password}
            onPress={() => void start()}
          />
          <Button label="Cancel" kind="plain" disabled={busy} onPress={clear} />
        </View>
      ) : null}
      {step === 'confirm' && setup ? (
        <View style={styles.form}>
          <Txt>{MANUAL}</Txt>
          <View testID="setup-secret">
            <Txt>{setup.secret}</Txt>
          </View>
          <Button label="Copy secret" kind="tinted" onPress={() => copySecret(setup.secret)} />
          <View testID="setup-uri">
            <Txt>{setup.uri}</Txt>
          </View>
          <Button label="Copy otpauth URI" kind="tinted" onPress={() => copySecret(setup.uri)} />
          <Button
            label="Open authenticator"
            kind="tinted"
            onPress={() => {
              setError('');
              void Linking.openURL(setup.uri).catch(() => setError(MANUAL));
            }}
          />
          <CredentialFields code={code} onCode={setCode} codeRequired />
          <Button
            label="Confirm and turn on"
            busy={busy}
            disabled={!code}
            onPress={() => void confirm()}
          />
          <Button label="Cancel setup" kind="plain" disabled={busy} onPress={clear} />
        </View>
      ) : null}
      {step === 'off' ? (
        <View style={styles.form}>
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
            label="Turn off"
            kind="danger"
            busy={busy}
            disabled={!password && !code}
            onPress={() => void turnOff()}
          />
          <Button label="Cancel" kind="plain" disabled={busy} onPress={clear} />
          <Txt>
            To get new backup codes later, turn two-step verification off and complete setup again.
          </Txt>
        </View>
      ) : null}
      {codes ? (
        <View style={styles.form} accessibilityLabel="Backup codes">
          <Txt face="headline">Save these backup codes now</Txt>
          <Txt>
            Each works once. They will not be shown again. New codes require turning two-step
            verification off and on.
          </Txt>
          <View testID="backup-codes">
            {codes.map((value) => (
              <Txt key={value}>{value}</Txt>
            ))}
          </View>
          <Button
            label="Copy backup codes"
            kind="tinted"
            onPress={() => copySecret(codes.join('\n'))}
          />
          <Button
            label="Save backup codes"
            kind="tinted"
            busy={saving}
            onPress={() => void save()}
          />
          <Button label="I kept my backup codes" onPress={keep} />
        </View>
      ) : null}
      <ActionError error={error} />
    </View>
  );
}

const styles = StyleSheet.create({ section: { gap: SPACE.md }, form: { gap: SPACE.md } });
