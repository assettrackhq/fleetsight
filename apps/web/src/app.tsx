// Asks who you are, then shows the five tabs inside the application frame.
// A shared clip and a mailed link sit outside all of it: no session, no sidebar, no fleet.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Location } from 'react-router-dom';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError, api, type Me, onSessionLost, useLoad } from './api';
import { Alarms } from './app/alarms.tsx';
import { adoptAppearance, forgetAppearanceRow } from './app/appearance.ts';
import { BrandHead, brandChanged } from './app/brand.ts';
import { chunk } from './app/chunks.ts';
import { adoptLimits } from './app/limits.ts';
import {
  adoptMeasurement,
  forgetMeasurement,
  measurementVersion,
  useMeasurement,
} from './app/measurement.ts';
import { adoptNotifying, forgetNotifyingRow } from './app/notifying.ts';
import { resumePush, stopPush } from './app/push.ts';
import { AppShell } from './components/layout/AppShell.tsx';
import { ErrorBoundary } from './components/ui/boundary.tsx';
import { FailedState } from './components/ui/feedback.tsx';
import { Receipt } from './components/ui/notice';
import { backgroundOf, isSettingsPath } from './lib/location.ts';
import { m } from './paraglide/messages.js';
import { adoptZones, forgetZones } from './readerZone.ts';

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
const ConfirmEmail = lazy(() => chunk.confirmEmail().then((m) => ({ default: m.ConfirmEmail })));
const SignIn = lazy(() => chunk.signIn().then((m) => ({ default: m.SignIn })));
const Objects = lazy(() => chunk.objects().then((m) => ({ default: m.ObjectsRoutes })));
const Log = lazy(() => chunk.log().then((m) => ({ default: m.LogRoutes })));
const Settings = lazy(() => chunk.settings().then((m) => ({ default: m.SettingsRoutes })));
const UnitScreen = lazy(() => chunk.unit().then((m) => ({ default: m.UnitScreen })));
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
          <Route path="/confirm-email/:token" element={<ConfirmEmail />} />
          {/* A sheet to print carries no sidebar and no tabs, so it sits outside the frame too. */}
          <Route path="/dashboards/:id/print" element={<PrintScreen />} />
          {/* Where `routly login` points: a door of its own that asks for a session itself. */}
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
  const [problem, setProblem] = useState<string | null>(null);
  const asking = useRef(false);
  const again = useRef(false);

  const ask = useCallback(() => {
    // A burst of calls that all met a 401 asks once.
    if (asking.current) return;
    asking.current = true;
    const seen = measurementVersion();
    api
      .get<Me>('/auth/me')
      .then(
        (user) => {
          adoptAppearance(user.appearance);
          adoptMeasurement(user.measurement, seen);
          adoptZones(user);
          adoptNotifying(user.notifying);
          adoptLimits(user.limits);
          void resumePush().catch(() => {});
          setMe(user);
          setProblem(null);
          setAsked(true);
          brandChanged();
        },
        (failed: Error) => {
          // Only a 401 says nobody is signed in; a 502 or a dropped connection says nothing about the session.
          if (failed instanceof ApiError && failed.status === 401) {
            forgetAppearanceRow();
            forgetMeasurement();
            forgetZones();
            forgetNotifyingRow();
            setMe(null);
            setProblem(null);
          } else setProblem(failed.message);
          setAsked(true);
        },
      )
      .finally(() => {
        asking.current = false;
        if (!again.current) return;
        again.current = false;
        ask();
      });
  }, []);

  /// After a write that changed `me`: an answer already on its way may predate it, so one more follows.
  const refresh = useCallback(() => {
    if (asking.current) again.current = true;
    else ask();
  }, [ask]);

  useEffect(() => ask(), [ask]);
  useEffect(() => onSessionLost(ask), [ask]);

  // Nothing is drawn until the session answers, or the console flashes its own door at
  // somebody who is already signed in.
  if (!asked) return null;
  if (!me) {
    if (problem !== null)
      return <FailedState title={m.common_error_unreachable()} error={problem} onRetry={refresh} />;
    return <SignIn onSignedIn={refresh} />;
  }
  return <Shell me={me} onSignedOut={() => setMe(null)} refresh={refresh} problem={problem} />;
}

interface ShellProps {
  me: Me;
  onSignedOut: () => void;
  refresh: () => void;
  /** Why the session could not be read again; the console stands on the answer before it. */
  problem: string | null;
}

function Shell({ me, onSignedOut, refresh, problem }: ShellProps) {
  // Subscribes the whole shell: a unit change in Settings redraws every screen at once.
  useMeasurement();
  const location = useLocation();
  const inSettings = isSettingsPath(location.pathname);
  // The modal opens over the screen the reader was on: the main routes render at the background
  // location while the modal route draws on top. A typed or reloaded settings address has no
  // background, so the home screen stands in for it.
  const background: Location = backgroundOf(location);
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
              forgetMeasurement();
              forgetZones();
              forgetNotifyingRow();
              onSignedOut();
              brandChanged();
            },
            () => {
              forgetAppearanceRow();
              forgetMeasurement();
              forgetZones();
              forgetNotifyingRow();
              onSignedOut();
              brandChanged();
            },
          )
      }
    >
      <Alarms />
      <Receipt />
      <ErrorBoundary resetKey={`${background.pathname}${background.search}`}>
        <Routes location={background}>
          <Route path="/" element={<Monitoring me={me} />} />
          <Route path="/units/:id" element={<UnitScreen me={me} />} />
          <Route path="/events" element={<Events me={me} />} />
          <Route path="/events/:id" element={<EventDetail me={me} />} />
          <Route path="/video/live" element={<Navigate to="/?view=live" replace />} />
          <Route path="/video/library" element={<Library me={me} />} />
          <Route path="/video" element={<Navigate to="/video/library" replace />} />
          <Route path="/reports" element={<Reports me={me} />} />
          <Route path="/reports/:id" element={<Report me={me} />} />
          <Route path="/dashboards" element={<DashboardsHome />} />
          {/* Before the id route, or a catalogue would be read as a screen called templates. */}
          <Route path="/dashboards/templates" element={<Templates me={me} />} />
          <Route path="/dashboards/:id" element={<Board me={me} />} />
          {/* One chunk for the whole section, so moving between its tabs fetches nothing. */}
          <Route path="/objects/*" element={<Objects me={me} />} />
          <Route path="/log/*" element={<Log me={me} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        {inSettings ? (
          <ErrorBoundary resetKey={location.pathname}>
            <Routes>
              <Route
                path="/settings/*"
                element={<Settings me={me} refresh={refresh} problem={problem} />}
              />
            </Routes>
          </ErrorBoundary>
        ) : null}
      </ErrorBoundary>
    </AppShell>
  );
}

export { useLoad };
