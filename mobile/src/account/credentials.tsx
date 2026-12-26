import { StyleSheet, View } from 'react-native';
import { ApiError, call, type Options } from '@/api/client';
import { readFailure } from '@/api/failure';
import type { Answer, Route, Verb } from '@/api/schema';
import { SPACE } from '@/theme';
import { Field, Refusal } from '@/ui';

export function CredentialFields({
  password,
  onPassword,
  code,
  onCode,
  codeRequired = false,
  passwordRequired = false,
}: {
  password?: string;
  onPassword?: (value: string) => void;
  code?: string;
  onCode?: (value: string) => void;
  codeRequired?: boolean;
  passwordRequired?: boolean;
}) {
  return (
    <View style={styles.fields}>
      {password !== undefined && onPassword ? (
        <Field
          label={`Password${passwordRequired ? ' *' : ''}`}
          value={password}
          onChangeText={onPassword}
          secure
          fill="password"
        />
      ) : null}
      {code !== undefined && onCode ? (
        <Field
          label={`Two-step or backup code${codeRequired ? ' *' : ''}`}
          value={code}
          onChangeText={onCode}
          keyboard="number-pad"
          fill="oneTimeCode"
        />
      ) : null}
    </View>
  );
}

/** Credential failures keep the session: ordinary reads, not these writes, own expiry handling. */
export function credentialFailure(reason: unknown, fallback: string, conflict = fallback) {
  if (!(reason instanceof ApiError) || reason.cancelled) return null;
  if (reason.status === 429) return 'Too many attempts. Wait before trying again.';
  if (reason.status === 409) return conflict;
  if (reason.status === 401) return fallback;
  return readFailure(reason, fallback);
}

export async function credentialRequest<P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M>,
): Promise<Answer<P, M>> {
  return call(base, method, path, options);
}

export function ActionError({ error }: { error: string }) {
  return <Refusal>{error}</Refusal>;
}

const styles = StyleSheet.create({ fields: { gap: SPACE.lg } });
