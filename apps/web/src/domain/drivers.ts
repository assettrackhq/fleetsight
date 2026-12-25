// Read-only driver choices for report and alert scopes. Membership belongs to the existing groups;
// the server resolves that roster as it is now, not at the window being reported.
import { api, type DriverList, type DriverRow, useLoad } from '@/api';
import { m } from '@/paraglide/messages.js';
import { useDriverGroups } from './driverGroups';

const ACTIVE_DRIVERS = '/drivers?status=active&pageSize=100';

/** Read every page of a paged driver list, preserving each row and refusing an incomplete answer. */
export async function readDriverPages(
  path: string,
  read: (path: string) => Promise<DriverList> = (one) => api.get<DriverList>(one),
): Promise<DriverList> {
  const separator = path.includes('?') ? '&' : '?';
  const first = await read(`${path}${separator}page=1`);
  const drivers = new Map<string, DriverRow>();
  for (const row of first.drivers) drivers.set(row.driver.id, row);
  let total = first.total;
  let page = 1;
  while (drivers.size < total) {
    page += 1;
    const next = await read(`${path}${separator}page=${page}`);
    let added = 0;
    for (const row of next.drivers) {
      if (drivers.has(row.driver.id)) continue;
      drivers.set(row.driver.id, row);
      added += 1;
    }
    total = next.total;
    // A repeated or empty page cannot reach the reported total; stop visibly instead of truncating.
    if (added === 0) throw new Error(m.reports_error_drivers_incomplete());
  }
  return { ...first, drivers: [...drivers.values()], total: drivers.size, page: 1 };
}

// Driver switching does not erase historical assignments; only current drivers may be newly picked.
export function useDrivers() {
  const {
    data,
    error: driverError,
    reload: reloadDrivers,
  } = useLoad<DriverList>(ACTIVE_DRIVERS, undefined, undefined, readDriverPages);
  const roster = useDriverGroups();
  return {
    drivers: data?.drivers ?? [],
    groups: roster.groups ?? [],
    error: driverError ?? roster.error,
    reload: () => {
      if (driverError) reloadDrivers();
      if (roster.error) roster.reload();
    },
  };
}
