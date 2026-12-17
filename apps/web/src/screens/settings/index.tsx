// The sections are one chunk, not eight: a tab is a few kilobytes of form, and fetching one on
// the first click blanks the whole page while it arrives, because the Suspense boundary that
// serves the screens sits above this shell.
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { can } from '@/access';
import type { Me } from '@/api';
import { FLEET_PAGES } from '@/app/extensions';
import { UnitViewsSettings } from '../unit/general/settings';
import { AlertsSettings } from './Alerts';
import { AlertFiringsPage } from './Alerts/firings';
import { AuditSettings } from './Audit.tsx';
import { EmailSettings } from './Email.tsx';
import { General } from './General.tsx';
import { KeysSettings } from './Keys';
import { PeopleSettings } from './People';
import { SensorTemplatesSettings } from './SensorTemplates';
import { SettingsShell } from './Shell.tsx';
import { UnitsSettings } from './Units';

const FLEET_SCREENS = FLEET_PAGES.map((p) => ({ ...p, Screen: lazy(p.screen) }));

/** The sections share a header and a sub-nav, so they are children of one shell, not a page each. */
export function SettingsRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route element={<SettingsShell me={me} />}>
        <Route index element={<General />} />
        {FLEET_SCREENS.map(({ path, may, Screen }) => (
          <Route
            key={path}
            path={path}
            element={
              // The sidebar hides a page the role may not open; a typed address lands on General.
              may && !can(me, may) ? (
                <Navigate to="/settings" replace />
              ) : (
                <Suspense>
                  <Screen />
                </Suspense>
              )
            }
          />
        ))}
        <Route path="brand" element={<Navigate to="/settings" replace />} />
        <Route path="appearance" element={<Navigate to="/account#appearance" replace />} />
        <Route path="notifications" element={<Navigate to="/account#notifications" replace />} />
        <Route path="alerts" element={<AlertsSettings />} />
        <Route path="alerts/firings" element={<AlertFiringsPage />} />
        <Route path="email" element={<EmailSettings />} />
        <Route path="units" element={<UnitsSettings />} />
        <Route path="unit-groups" element={<Moved to="/objects/unit-groups" />} />
        <Route path="zones" element={<Moved to="/objects/zones" />} />
        <Route path="sensor-templates" element={<SensorTemplatesSettings />} />
        <Route path="unit-views" element={<UnitViewsSettings me={me} />} />
        <Route path="users" element={<PeopleSettings />} />
        <Route path="people" element={<Moved to="/settings/users" />} />
        <Route path="sharing" element={<Navigate to="/video/library" replace />} />
        <Route path="keys" element={<KeysSettings />} />
        <Route path="audit" element={<AuditSettings />} />
      </Route>
    </Routes>
  );
}

/** A page that moved, with what its old link asked for: `?zone=` still opens that zone. */
function Moved({ to }: { to: string }) {
  return <Navigate to={{ pathname: to, search: useLocation().search }} replace />;
}
