// Accepting an invitation creates a person, not a session. The existing sign-in follows separately.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/api/session';
import { installOrigin, signInAfterJoin } from '@/invitation/handoff';
import { joinFailure, joinInstall, PASSWORD_MINIMUM } from '@/invitation/join';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { type RouteParams, to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Button, Empty, Field, Icon, Refusal, Txt } from '@/ui';

const INSTALL_REFUSAL = 'No validated install address is available. Choose an install first.';

export default function JoinInvitation() {
  const { token } = useLocalSearchParams<RouteParams['join']>();
  const { phase, base, me, trouble, retry, signOut } = useSession();
  const goBack = useBack(to('fleet'));
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const { c } = useTheme();
  // The ref guards the keyboard's immediate second submit; the generation disowns an old answer.
  const submitting = useRef(false);
  const running = useRef<{ generation: number; stop: AbortController } | null>(null);
  const generation = useRef(0);
  const origin = installOrigin(base);
  const invitation = typeof token === 'string' ? token : '';
  const ready = Boolean(origin && invitation && name.trim() && password.length >= PASSWORD_MINIMUM);

  useEffect(
    () => () => {
      generation.current += 1;
      running.current?.stop.abort();
      running.current = null;
    },
    [],
  );

  if (phase === 'starting' && trouble)
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background }}>
        <Empty icon="wifi.exclamationmark">{trouble}</Empty>
        <View style={{ alignItems: 'center' }}>
          <Button label="Try again" kind="tinted" onPress={() => void retry()} />
        </View>
      </View>
    );
  if (phase === 'starting') return <Busy label="Looking for your install…" />;

  if (phase === 'in') {
    return (
      <ScrollView
        contentContainerStyle={{
          padding: GUTTER,
          paddingTop: insets.top + SPACE.xxl,
          gap: SPACE.lg,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <Icon name="person.crop.circle.fill" size={44} tone="accent" />
        <View style={{ gap: SPACE.xs }}>
          <Txt face="large" heading>
            Already signed in
          </Txt>
          <Txt face="subhead" tone="muted">
            {me?.name ?? 'This install account'}
          </Txt>
          {me?.email ? <Txt tone="muted">{me.email}</Txt> : null}
          <Txt tone="muted">Sign out before accepting this invitation for somebody else.</Txt>
        </View>
        <Button label="Sign out and join" onPress={() => void signOut()} />
        <Button label="Cancel" kind="tinted" onPress={goBack} />
      </ScrollView>
    );
  }

  const submit = async () => {
    if (submitting.current || !ready || !origin) return;
    submitting.current = true;
    setBusy(true);
    setRefusal(null);
    const mine = { generation: ++generation.current, stop: new AbortController() };
    running.current = mine;
    try {
      await joinInstall(origin, invitation, name.trim(), password, mine.stop.signal);
      if (running.current?.generation !== mine.generation) return;
      router.replace(signInAfterJoin(origin));
    } catch (reason) {
      if (running.current?.generation !== mine.generation) return;
      const message = joinFailure(reason);
      if (message) {
        feel.refused();
        setRefusal(message);
      }
    } finally {
      if (running.current?.generation === mine.generation) {
        running.current = null;
        submitting.current = false;
        setBusy(false);
      }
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
          <Icon
            name="person.badge.plus"
            size={44}
            tone="accent"
            style={{ marginBottom: SPACE.md }}
          />
          <Txt face="large" heading>
            Join the install
          </Txt>
          <Txt face="subhead" tone="muted">
            {origin ?? 'No validated install address is available.'}
          </Txt>
          <Txt tone="muted">
            Choose your display name and a password of at least {PASSWORD_MINIMUM} characters.
          </Txt>
        </View>
        <Field
          label="Name"
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          fill="name"
          returnKey="next"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secure
          fill="newPassword"
          returnKey="go"
          onSubmitEditing={() => void submit()}
        />
        <Refusal>{origin ? refusal : INSTALL_REFUSAL}</Refusal>
        <Button label="Join" onPress={() => void submit()} busy={busy} disabled={!ready} />
        {origin ? null : (
          <Button
            label="Choose install"
            kind="tinted"
            onPress={() => router.replace(to('signIn', {}))}
          />
        )}
        <Button label="Cancel" kind="tinted" onPress={goBack} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
