// The modal sections that come from the person's own page: Account holds the profile, password,
// two-step and API-key forms that were one page, and Appearance and Notifications hold the rows
// those sections had. Each uses the same `RowSection` cards the page used, so the rows keep their
// table look inside the modal; the column reads full width there and stays capped on its own
// elsewhere.

import type { ReactNode } from 'react';
import type { Me } from '@/api';
import { ContentColumn } from '@/components/layout/ContentContext';
import { RowSection } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import {
  DeleteAccountSection,
  KeysSection,
  PasskeysSection,
  PasswordSection,
  ProfileSection,
  TwoFactorSection,
} from '@/screens/account';
import { AppearanceRows } from './Appearance';
import { MeasurementRows } from './Measurement';
import { NotificationRows } from './Notifications';
import { SectionHead } from './SectionHead';
import { TimeZoneRows } from './TimeZone';

function Column({ children }: { children: ReactNode }) {
  return <ContentColumn>{children}</ContentColumn>;
}

export function AccountSection({ me, refresh }: { me: Me; refresh: () => void }) {
  return (
    <Column>
      <SectionHead />
      <RowSection title={m.common_term_profile()}>
        <ProfileSection me={me} refresh={refresh} />
        <TimeZoneRows me={me} refresh={refresh} />
      </RowSection>
      <RowSection title={m.common_term_password()}>
        <PasswordSection me={me} refresh={refresh} />
      </RowSection>
      <RowSection title={m.account_panel_two_factor()}>
        <TwoFactorSection me={me} refresh={refresh} />
      </RowSection>
      <PasskeysSection me={me} refresh={refresh} />
      <RowSection title={m.account_panel_api_keys()}>
        <KeysSection me={me} refresh={refresh} />
      </RowSection>
      <RowSection title={m.account_button_delete_account()}>
        <DeleteAccountSection me={me} refresh={refresh} />
      </RowSection>
    </Column>
  );
}

export function AppearanceSection() {
  return (
    <Column>
      <SectionHead />
      <RowSection title={m.common_term_appearance()}>
        <AppearanceRows />
      </RowSection>
    </Column>
  );
}

export function MeasurementSection() {
  return (
    <Column>
      <SectionHead />
      <RowSection title={m.settings_nav_measurement()}>
        <MeasurementRows />
      </RowSection>
    </Column>
  );
}

export function NotificationsSection() {
  return (
    <Column>
      <SectionHead />
      <RowSection title={m.common_term_notifications()}>
        <NotificationRows />
      </RowSection>
    </Column>
  );
}
