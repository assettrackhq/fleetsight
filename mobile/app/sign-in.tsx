// Three things to type and sometimes a fourth: this app is not tied to one install, so the
// address is asked for first and kept for next time.
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { lastInstall, useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { GUTTER, SPACE } from '@/theme';
import { Button, Field, Icon, Refusal, Txt } from '@/ui';

export default function SignIn() {
  const { phase, signIn } = useSession();
  const [base, setBase] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [wantsCode, setWantsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    void lastInstall().then((saved) => {
      if (saved) setBase((typed) => typed || saved);
    });
  }, []);

  if (phase === 'in') return <Redirect href="/" />;

  const submit = async () => {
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

  const ready = base.trim().length > 0 && email.trim().length > 0 && password.length > 0;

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
            FleetSight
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
        />
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboard="email-address"
          fill="username"
          returnKey="next"
        />
        <Field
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
        {refusal ? <Refusal>{refusal}</Refusal> : null}
        <Button
          label={wantsCode ? 'Confirm' : 'Sign in'}
          onPress={() => void submit()}
          busy={busy}
          disabled={!ready}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
