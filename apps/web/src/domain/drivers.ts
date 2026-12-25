// Read-only driver choices for report and alert scopes. Membership belongs to the existing groups;
// the server resolves that roster as it is now, not at the window being reported.
import { type DriverList, useLoad } from '@/api';
import { useDriverGroups } from './driverGroups';

// Driver switching does not erase historical assignments; only current drivers may be newly picked.
export function useDrivers() {
  const { data, error: driverError } = useLoad<DriverList>('/drivers?status=active&pageSize=100');
  const roster = useDriverGroups();
  return {
    drivers: data?.drivers ?? [],
    groups: roster.groups ?? [],
    error: driverError ?? roster.error,
  };
}
