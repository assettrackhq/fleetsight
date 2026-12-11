// Asks who you are, then shows the five tabs inside the application frame.
// A shared clip and a mailed link sit outside all of it: no session, no sidebar, no fleet.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { can } from './access';
import { api, type Me, type Settings as SettingsRow, useLoad } from './api';
import { Alarms } from './app/alarms.tsx';
import { adoptAppearance, forgetAppearanceRow } from './app/appearance.ts';
import { BrandHead, brandChanged } from './app/brand.ts';
import { chunk } from './app/chunks.ts';
import { adoptLimits } from './app/limits.ts';
import { adoptNotifying, forgetNotifyingRow } from './app/notifying.ts';
import { resumePush, stopPush } from './app/push.ts';
import { AppShell } from './components/layout/AppShell.tsx';
import { Receipt } from './components/ui/notice';

/// Screens load as their own chunks: the map and the charts weigh a megabyte each, and
/// only some routes want either, so neither belongs in the entry download. The downloads
/// themselves are named in app/chunks.ts, where a link can reach them to warm one early.
const DashboardsHome = lazy(() => chunk.dashboards().then((m) => ({ default: m.DashboardsHome })));
const Board = lazy(() => chunk.board().then((m) => ({ default: m.Board })));
const PrintScreen = lazy(() => chunk.print().then((m) => ({ default: m.PrintScreen })));
const Templates = lazy(() => chunk.templates().then((m) => ({ default: m.Templates })));
const EventDetail = lazy(() => chunk.eventDetail().then((m) => ({ default: m.EventDetail })));
const Events = lazy(() => chunk.events().then((m) => ({ default: m.Events })));
const Monitoring = lazy(() => chunk.monitoring().then((m) => ({ default: m.Monitoring })));
const Reports = lazy(() => chunk.reports().then((m) => ({ default: m.Reports })));
const Report = lazy(() => chunk.report().then((m) => ({ default: m.Report })));
const Share = lazy(() => chunk.share().then((m) => ({ default: m.Share })));
const Shared = lazy(() => chunk.shared().then((m) => ({ default: m.Shared })));
const ChoosePassword = lazy(() => chunk.password().then((m) => ({ default: m.ChoosePassword })));
const BrandSetup = lazy(() => chunk.brandSetup().then((m) => ({ default: m.BrandSetup })));
const SignIn = lazy(() => chunk.signIn().then((m) => ({ default: m.SignIn })));
const Settings = lazy(() => chunk.settings().then((m) => ({ default: m.SettingsRoutes })));
const UnitScreen = lazy(() => chunk.unit().then((m) => ({ default: m.UnitScreen })));
const History = lazy(() => chunk.history().then((m) => ({ default: m.History })));
const Library = lazy(() => chunk.library().then((m) => ({ default: m.Library })));
const Device = lazy(() => chunk.device().then((m) => ({ default: m.DevicePage })));

export function App() {
  return (
    <BrowserRouter>
      <BrandHead />
      <Suspense fallback={<div className="min-h-dvh" />}>
        <Routes>
          {/* Before the session question: a recipient of a link has no account here. */}
          <Route path="/share/:token" element={<Share />} />
          <Route path="/shared/:token" element={<Shared />} />
          {/* A mailed link: the token is the proof, and there is no session to ask for yet. */}
          <Route path="/join/:token" element={<ChoosePassword kind="join" />} />
          <Route path="/reset/:token" element={<ChoosePassword kind="reset" />} />
          {/* A sheet to print carries no sidebar and no tabs, so it sits outside the frame too. */}
          <Route path="/dashboards/:id/print" element={<PrintScreen />} />
          {/* Where `fleetsight login` points: a door of its own that asks for a session itself. */}
          <Route path="/device" element={<Device />} />
          <Route path="*" element={<Console />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

function Console() {
  const [me, setMe] = useState<Me | null>(null);
  const [asked, setAsked] = useState(false);

  const refresh = useCallback(() => {
    api.get<Me>('/auth/me').then(
      (user) => {
        adoptAppearance(user.appearance);
        adoptNotifying(user.notifying);
        adoptLimits(user.limits);
        void resumePush().catch(() => {});
        setMe(user);
        setAsked(true);
        brandChanged();
      },
      () => {
        forgetAppearanceRow();
        forgetNotifyingRow();
        setMe(null);
        setAsked(true);
      },
    );
  }, []);

  useEffect(() => refresh(), [refresh]);

  // Nothing is drawn until the session answers, or the console flashes its own door at
  // somebody who is already signed in.
  if (!asked) return null;
  if (!me) return <SignIn onSignedIn={refresh} />;
  if (can(me, 'settings.write'))
    return <FirstRun me={me} onSignedOut={() => setMe(null)} refresh={refresh} />;
  return <Shell me={me} onSignedOut={() => setMe(null)} refresh={refresh} />;
}

/// Someone who may change settings meets the brand setup once, before the console: finishing it
/// and skipping it both mark it done, for everyone. Nothing is drawn until settings answer, or
/// the console would flash before the setup replaces it.
function FirstRun({ me, onSignedOut, refresh }: ShellProps) {
  const { data, reload } = useLoad<SettingsRow>('/settings');
  if (!data) return null;
  if (!data.brandSetUp)
    return (
      <Suspense fallback={null}>
        <BrandSetup me={me} onDone={reload} />
      </Suspense>
    );
  return <Shell me={me} onSignedOut={onSignedOut} refresh={refresh} />;
}

interface ShellProps {
  me: Me;
  onSignedOut: () => void;
  refresh: () => void;
}

function Shell({ me, onSignedOut, refresh }: ShellProps) {
  return (
    <AppShell
      me={me}
      // Ending a second session hands the browser back to the first, so who is signed in is asked again.
      onExitActing={() => void api.post('/auth/sign-out').then(refresh, refresh)}
      onSignOut={() =>
        /// A signed-out browser has nobody to show an alarm to, so it stops being pushed first,
        /// while the session that subscribed it can still say so.
        void stopPush()
          .catch(() => {})
          .then(() => api.post('/auth/sign-out'))
          .then(
            () => {
              forgetAppearanceRow();
              forgetNotifyingRow();
              onSignedOut();
              brandChanged();
            },
            () => {
              forgetAppearanceRow();
              forgetNotifyingRow();
              onSignedOut();
              brandChanged();
            },
          )
      }
    >
      <Alarms />
      <Receipt />
      <Routes>
        <Route path="/" element={<Monitoring me={me} />} />
        <Route path="/units/:id" element={<UnitScreen me={me} />} />
        <Route path="/events" element={<Events me={me} />} />
        <Route path="/events/:id" element={<EventDetail me={me} />} />
        <Route path="/video/live" element={<Navigate to="/?view=live" replace />} />
        <Route path="/video/library" element={<Library me={me} />} />
        <Route path="/video/requests" element={<History me={me} />} />
        <Route path="/video/history" element={<Navigate to="/video/requests" replace />} />
        <Route path="/video" element={<Navigate to="/video/library" replace />} />
        <Route path="/reports" element={<Reports me={me} />} />
        <Route path="/reports/:id" element={<Report me={me} />} />
        <Route path="/dashboards" element={<DashboardsHome />} />
        {/* Before the id route, or a catalogue would be read as a screen called templates. */}
        <Route path="/dashboards/templates" element={<Templates me={me} />} />
        <Route path="/dashboards/:id" element={<Board me={me} />} />
        {/* One chunk for the whole section, so moving between its tabs fetches nothing. */}
        <Route path="/settings/*" element={<Settings me={me} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export { useLoad };
