// The signed-in person's own sections, now the Account section of the Settings modal. The page that
// once held them all is gone; each file is one part of the list.
import type { Me } from '@/api';

export interface AccountProps {
  me: Me;
  /** Asks who is signed in again, after a change to the person the console holds. */
  refresh: () => void;
}

export { DeleteAccountSection } from './deleteAccount';
export { KeysSection } from './keys';
export { PasskeysSection } from './passkeys';
export { PasswordSection } from './password';
export { ProfileSection } from './profile';
export { TwoFactorSection } from './twoFactor';
