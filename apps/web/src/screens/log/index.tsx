// One chunk for the section, as Objects is, so moving between its pages fetches nothing.
import { Navigate, Route, Routes } from 'react-router-dom';
import type { Me } from '@/api';
import { LOG, landing } from '@/app/nav';
import { AlertFiringsPage } from './Alerts';
import { ApiRequests } from './ApiRequests';
import { AuditSettings } from './Audit';
import { LogShell } from './Shell';
import { VideoRequests } from './VideoRequests';

export function LogRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route element={<LogShell me={me} />}>
        {/* The first page the role may open, not Audit for someone who may not read it. */}
        <Route index element={<Navigate to={landing(LOG, me)} replace />} />
        <Route path="audit" element={<AuditSettings />} />
        <Route path="api-requests" element={<ApiRequests />} />
        <Route path="alerts" element={<AlertFiringsPage />} />
        <Route path="video-requests" element={<VideoRequests me={me} />} />
      </Route>
    </Routes>
  );
}
