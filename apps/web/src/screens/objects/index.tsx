// One chunk for the section, as Settings is, so moving between its pages fetches nothing.
import { Navigate, Route, Routes } from 'react-router-dom';
import type { Me } from '@/api';
import { DriverGroupsPage } from './DriverGroups';
import { DriversPage } from './Drivers';
import { ObjectsShell } from './Shell.tsx';
import { DuePage, FilesPage } from './Tacho';
import { UnitGroupsPage } from './UnitGroups';
import { UnitsSettings } from './Units';
import { UnitViewsSettings } from './UnitViews';
import { ZoneGroupsPage } from './ZoneGroups';
import { ZonesPage } from './Zones';

export function ObjectsRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route element={<ObjectsShell me={me} />}>
        <Route index element={<Navigate to="units" replace />} />
        <Route path="units" element={<UnitsSettings />} />
        <Route path="units/groups" element={<UnitGroupsPage />} />
        <Route path="units/views" element={<UnitViewsSettings me={me} />} />
        <Route path="drivers" element={<DriversPage />} />
        <Route path="drivers/groups" element={<DriverGroupsPage />} />
        <Route path="zones" element={<ZonesPage />} />
        <Route path="zones/groups" element={<ZoneGroupsPage />} />
        <Route path="tacho" element={<DuePage />} />
        <Route path="tacho/files" element={<FilesPage />} />
        <Route path="tacho/unmatched" element={<FilesPage unmatched />} />
        <Route path="tacho/cards" element={<DuePage cards />} />
      </Route>
    </Routes>
  );
}
