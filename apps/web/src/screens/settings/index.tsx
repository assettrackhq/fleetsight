// The Settings modal's routes: one chunk, so moving between its sections fetches nothing. The modal
// opens over whatever screen the reader was on (the background location the router holds), or over
// the home screen when the address was typed or reloaded.
import { lazy, Suspense } from 'react';
import type { Location } from 'react-router-dom';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Me } from '@/api';
import { FLEET_PAGES } from '@/app/extensions';
import { useMove } from '@/components/nav';
import { usePhone } from '@/lib/usePhone';
import { AlertsSettings } from './Alerts';
import { CommandTemplatesSettings } from './CommandTemplates';
import { General } from './General.tsx';
import { KeysSettings } from './Keys';
import { PeopleSettings } from './People';
import { SectionHead } from './SectionHead';
import { SensorTemplatesSettings } from './SensorTemplates';
import { SettingsModal } from './Shell.tsx';
import {
  AccountSection,
  AppearanceSection,
  MeasurementSection,
  NotificationsSection,
} from './sections';
import { TimeAlertsSettings } from './TimeAlerts';
import { TrashSettings } from './Trash';

const FLEET_SCREENS = FLEET_PAGES.map((p) => ({ ...p, Screen: lazy(p.screen) }));

export function SettingsRoutes({
  me,
  refresh,
  problem,
}: {
  me: Me;
  refresh: () => void;
  problem: string | null;
}) {
  const location = useLocation();
  const move = useMove();
  const phone = usePhone();
  const state = location.state as { backgroundLocation?: Location } | null;
  const close = () => {
    if (state?.backgroundLocation) move(-1);
    else move('/', { replace: true });
  };

  return (
    <Routes>
      <Route element={<SettingsModal me={me} phone={phone} onClose={close} />}>
        <Route
          index
          element={
            phone ? null : <Navigate to="/settings/account" replace state={location.state} />
          }
        />
        <Route path="account" element={<AccountSection me={me} refresh={refresh} />} />
        <Route path="measurement" element={<MeasurementSection />} />
        <Route path="appearance" element={<AppearanceSection />} />
        <Route path="notifications" element={<NotificationsSection />} />
        <Route path="general" element={<General refresh={refresh} problem={problem} />} />
        <Route path="users" element={<PeopleSettings />} />
        <Route path="access" element={<KeysSettings />} />
        <Route path="trash" element={<TrashSettings />} />
        <Route path="templates/sensors/*" element={<SensorTemplatesSettings />} />
        <Route path="templates/alerts/*" element={<AlertsSettings />} />
        <Route path="templates/commands/*" element={<CommandTemplatesSettings />} />
        <Route path="time-alerts/*" element={<TimeAlertsSettings />} />

        {FLEET_SCREENS.map(({ path, Screen }) => (
          <Route
            key={path}
            path={path}
            element={
              <>
                <SectionHead />
                <Suspense>
                  <Screen />
                </Suspense>
              </>
            }
          />
        ))}
        {/* Alert letters sent before the Log section link here. */}
        <Route
          path="alerts/firings"
          element={<Navigate to={`/log/alerts${location.search}${location.hash}`} replace />}
        />
        {/* A moved address, a disabled section or a mistype: Account, never a blank panel. */}
        <Route
          path="*"
          element={<Navigate to="/settings/account" replace state={location.state} />}
        />
      </Route>
    </Routes>
  );
}
