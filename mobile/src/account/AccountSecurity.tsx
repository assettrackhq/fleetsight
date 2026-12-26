import { SPACE } from '@/theme';
import { Divider, Inset } from '@/ui';
import { DeleteAccount } from './DeleteAccount';
import { Passkeys } from './Passkeys';
import { TwoFactor } from './TwoFactor';

export function AccountSecurity() {
  return (
    <Inset gap={SPACE.xl}>
      <TwoFactor />
      <Divider />
      <Passkeys />
      <Divider />
      <DeleteAccount />
    </Inset>
  );
}
