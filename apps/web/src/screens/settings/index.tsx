// The sections are one chunk, not eight: a tab is a few kilobytes of form, and fetching one on
// the first click blanks the whole page while it arrives, because the Suspense boundary that
// serves the screens sits above this shell.
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Me } from '@/api';
import { UnitViewsSettings } from '../unit/general/settings';
import { AlertsSettings } from './Alerts';
import { AlertFiringsPage } from './Alerts/firings';
import { AppearanceSettings } from './Appearance.tsx';
import { AuditSettings } from './Audit.tsx';
import { BrandSettings } from './Brand';
import { EmailSettings } from './Email.tsx';
import { Install } from './Install.tsx';
import { KeysSettings } from './Keys';
import { NotificationSettings } from './Notifications.tsx';
import { PeopleSettings } from './People';
import { SensorTemplatesSettings } from './SensorTemplates';
import { SettingsShell } from './Shell.tsx';
import { UnitsSettings } from './Units';

/** The sections share a header and a sub-nav, so they are children of one shell, not a page each. */
export function SettingsRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route element={<SettingsShell me={me} />}>
        <Route index element={<Install />} />
        <Route path="brand" element={<BrandSettings />} />
        <Route path="appearance" element={<AppearanceSettings />} />
        <Route path="notifications" element={<NotificationSettings />} />
        <Route path="alerts" element={<AlertsSettings />} />
        <Route path="alerts/firings" element={<AlertFiringsPage />} />
        <Route path="email" element={<EmailSettings />} />
        <Route path="units" element={<UnitsSettings />} />
        <Route path="unit-groups" element={<Moved to="/objects/unit-groups" />} />
        <Route path="zones" element={<Moved to="/objects/zones" />} />
        <Route path="sensor-templates" element={<SensorTemplatesSettings />} />
        <Route path="unit-views" element={<UnitViewsSettings me={me} />} />
        <Route path="people" element={<PeopleSettings />} />
        <Route path="sharing" element={<Navigate to="/video/library" replace />} />
        <Route path="keys" element={<KeysSettings />} />
        <Route path="audit" element={<AuditSettings />} />
      </Route>
    </Routes>
  );
}

/** A page that moved to Objects, with what its old link asked for: `?zone=` still opens that zone. */
function Moved({ to }: { to: string }) {
  return <Navigate to={{ pathname: to, search: useLocation().search }} replace />;
}
