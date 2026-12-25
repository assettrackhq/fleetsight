// Three things to type and sometimes a fourth: this app is not tied to one install, so the
// address is asked for first and kept for next time.
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, type TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { lastInstall, useSession } from '@/api/session';
import { installOrigin } from '@/invitation/handoff';
import { feel } from '@/lib/feel';
import { type RouteParams, to } from '@/navigation/routes';
import { GUTTER, SPACE } from '@/theme';
import { Button, Field, Icon, Refusal, Txt } from '@/ui';

export default function SignIn() {
  const { phase, signIn, cleanupPending, retryDeletion, trouble } = useSession();
  const { base: handedOff } = useLocalSearchParams<RouteParams['signIn']>();
  const linked = installOrigin(handedOff);
  const [base, setBase] = useState(linked ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [wantsCode, setWantsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const emailField = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordField = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (linked) {
      setBase(linked);
      return;
    }
    void lastInstall().then((saved) => {
      if (saved) setBase((typed) => typed || saved);
    });
  }, [linked]);

  if (phase === 'in') return <Redirect href={to('fleet')} />;

  const recover = async () => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    // A failure belongs to pending recovery; do not erase its provider explanation.
    try {
      await retryDeletion();
    } catch (reason) {
      setRefusal(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const ready =
    base.trim().length > 0 && email.trim().length > 0 && password.length > 0 && !cleanupPending;

  const submit = async () => {
    // The keyboard's own Go key reaches here without the button's disabled state: a second press
    // would spend a one-time code twice.
    if (busy || !ready) return;
    setBusy(true);
    setRefusal(null);
    try {
      const went = await signIn(base.trim(), email.trim(), password, code.trim() || undefined);
      // A code is wanted, not refused: the password stays typed so only the code is asked for.
      if (went === 'code') setWantsCode(true);
    } catch (reason) {
      feel.refused();
      setRefusal(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{
          padding: GUTTER,
          paddingTop: insets.top + SPACE.xxl,
          gap: SPACE.lg,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ gap: SPACE.xs, marginBottom: SPACE.sm }}>
          <Icon name="car.2.fill" size={44} tone="accent" style={{ marginBottom: SPACE.md }} />
          <Txt face="large" heading>
            Routly
          </Txt>
          <Txt face="subhead" tone="muted">
            Sign in to the install you review for.
          </Txt>
        </View>
        <Field
          label="Install address"
          value={base}
          onChangeText={setBase}
          placeholder="https://fleet.example.com"
          keyboard="url"
          fill="URL"
          returnKey="next"
          onSubmitEditing={() => emailField.current?.focus()}
        />
        <Field
          ref={emailField}
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboard="email-address"
          fill="username"
          returnKey="next"
          onSubmitEditing={() => passwordField.current?.focus()}
        />
        <Field
          ref={passwordField}
          label="Password"
          value={password}
          onChangeText={setPassword}
          secure
          fill="password"
          returnKey="go"
          onSubmitEditing={() => void submit()}
        />
        {wantsCode ? (
          <Field
            label="Six-digit code"
            value={code}
            onChangeText={setCode}
            keyboard="number-pad"
            placeholder="000000"
            fill="oneTimeCode"
            returnKey="go"
            onSubmitEditing={() => void submit()}
          />
        ) : null}
        <Refusal>{cleanupPending ? (trouble ?? refusal) : refusal}</Refusal>
        {cleanupPending ? (
          <>
            <Txt>
              Local cleanup could not be checked. Retry before signing in. If an account deletion
              was accepted, no password or code is needed to finish clearing the device.
            </Txt>
            <Button label="Retry local cleanup" busy={busy} onPress={() => void recover()} />
          </>
        ) : null}
        <Button
          label={wantsCode ? 'Confirm' : 'Sign in'}
          onPress={() => void submit()}
          busy={busy}
          disabled={!ready}
        />
        <Button label="Forgot password?" kind="plain" onPress={() => router.push(to('forgot'))} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
