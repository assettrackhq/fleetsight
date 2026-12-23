import type { Me } from '@/api';
import { Hash, Lock } from '@/components/icons';
import { InputRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

/** Everything the account has: the password, and the code as well while two-factor is on. */
export function ProofRows({
  me,
  password,
  setPassword,
  code,
  setCode,
}: {
  me: Pick<Me, 'twoFactor'>;
  password: string;
  setPassword: (value: string) => void;
  code: string;
  setCode: (value: string) => void;
}) {
  return (
    <>
      <InputRow
        icon={Lock}
        label={m.account_field_current_password()}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.currentTarget.value)}
      />
      {me.twoFactor ? (
        <InputRow
          icon={Hash}
          label={m.account_field_authenticator_code()}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.currentTarget.value)}
        />
      ) : null}
    </>
  );
}
