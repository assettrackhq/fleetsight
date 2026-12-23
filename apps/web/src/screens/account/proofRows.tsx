import type { Me } from '@/api';
import { Hash, Lock } from '@/components/icons';
import { InputRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

/** The proof the account can give: the password, and the code beside it while two-factor is on.
 *  Whether both are needed or either will do is the dialog's to say. */
export function ProofRows({
  me,
  password,
  setPassword,
  code,
  setCode,
  focus = false,
}: {
  me: Pick<Me, 'twoFactor'>;
  password: string;
  setPassword: (value: string) => void;
  code: string;
  setCode: (value: string) => void;
  /** Whether the dialog opens with the password focused: nothing is typed before it. */
  focus?: boolean;
}) {
  return (
    <>
      <InputRow
        icon={Lock}
        label={m.account_field_current_password()}
        type="password"
        autoComplete="current-password"
        data-autofocus={focus || undefined}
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
