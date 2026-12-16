// One chunk for the section, as Settings is, so moving between its pages fetches nothing.
import { Navigate, Route, Routes } from 'react-router-dom';
import type { Me } from '@/api';
import { DriversPage } from './Drivers';
import { ObjectsShell } from './Shell.tsx';
import { UnitGroupsPage } from './UnitGroups';
import { ZoneGroupsPage } from './ZoneGroups';
import { ZonesPage } from './Zones';

export function ObjectsRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route element={<ObjectsShell me={me} />}>
        <Route index element={<Navigate to="zones" replace />} />
        <Route path="zones" element={<ZonesPage />} />
        <Route path="zones/groups" element={<ZoneGroupsPage />} />
        <Route path="unit-groups" element={<UnitGroupsPage />} />
        <Route path="drivers" element={<DriversPage />} />
      </Route>
    </Routes>
  );
}
