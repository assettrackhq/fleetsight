// The signed-in person's own page: who they are, how they sign in, their API keys and how the
// console looks and reaches them. One column of sections; nothing here is the fleet's.
import type { Me } from '@/api';
import { UserRound } from '@/components/icons';
import { FormPage } from '@/components/layout/FormPage';
import { Page } from '@/components/layout/Page';
import { m } from '@/paraglide/messages.js';
import { AppearanceSection } from './appearance';
import { KeysSection } from './keys';
import { NotificationsSection } from './notifications';
import { PasswordSection } from './password';
import { ProfileSection } from './profile';
import { TwoFactorSection } from './twoFactor';

export interface AccountProps {
  me: Me;
  /** Asks who is signed in again, after a change to the person the console holds. */
  refresh: () => void;
}

export function AccountScreen(props: AccountProps) {
  return (
    <Page icon={UserRound} title={m.common_term_account()}>
      <FormPage
        sections={[
          { id: 'profile', title: m.common_term_profile(), body: <ProfileSection {...props} /> },
          {
            id: 'password',
            title: m.common_term_password(),
            body: <PasswordSection {...props} />,
          },
          {
            id: 'two-factor',
            title: m.account_panel_two_factor(),
            body: <TwoFactorSection {...props} />,
          },
          { id: 'api-keys', title: m.account_panel_api_keys(), body: <KeysSection {...props} /> },
          {
            id: 'appearance',
            title: m.common_term_appearance(),
            body: <AppearanceSection {...props} />,
          },
          {
            id: 'notifications',
            title: m.common_term_notifications(),
            body: <NotificationsSection {...props} />,
          },
        ]}
      />
    </Page>
  );
}
