// Objects is a few pages, as Settings is: the sidebar picks which, the Outlet renders it, and every
// page reads `me` off the outlet context. Units holds its groups and views as two more tabs, Zones
// its groups as a second tab, and Tachograph its four views, each with its own address.
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { can } from '@/access';
import type { Me } from '@/api';
import { OBJECTS } from '@/app/nav';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Segmented } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';

const UNITS = '/objects/units';
const UNIT_GROUPS = '/objects/units/groups';
const UNIT_VIEWS = '/objects/units/views';
const UNITS_TABS = [
  { value: UNITS, label: () => m.common_term_units() },
  { value: UNIT_GROUPS, label: () => m.shell_nav_unit_groups() },
  { value: UNIT_VIEWS, label: () => m.shell_nav_unit_views() },
];
const DRIVER_GROUPS = '/objects/drivers/groups';
const ZONES = '/objects/zones';
const ZONE_GROUPS = '/objects/zones/groups';
const TACHO = '/objects/tacho';
const TACHO_TABS = [
  { value: TACHO, label: () => m.tacho_tab_due() },
  { value: `${TACHO}/files`, label: () => m.tacho_tab_files() },
  { value: `${TACHO}/unmatched`, label: () => m.tacho_tab_unmatched() },
  { value: `${TACHO}/cards`, label: () => m.tacho_tab_cards() },
];

export function ObjectsShell({ me }: { me: Me }) {
  const { pathname } = useLocation();
  const path = pathname.toLowerCase();
  const go = useGo();
  const mayWrite = can(me, 'settings.write');
  // The Views tab was a Settings page: it still needs settings.write. A typed address lands on
  // Units, and the tab itself is left out below.
  if (!mayWrite && path.startsWith(UNIT_VIEWS)) return <Navigate to={UNITS} replace />;
  if (!can(me, 'drivers.read') && path.startsWith('/objects/drivers'))
    return <Navigate to={UNITS} replace />;
  if (!can(me, 'tacho.read') && path.startsWith(TACHO)) return <Navigate to={UNITS} replace />;
  const unitTabs = mayWrite ? UNITS_TABS : UNITS_TABS.filter((tab) => tab.value !== UNIT_VIEWS);
  const title = OBJECTS.pages?.find((p) => path.startsWith(p.to))?.label ?? OBJECTS.label;
  const tacho = TACHO_TABS.filter((tab) => path.startsWith(tab.value)).at(-1);
  const units = unitTabs.filter((tab) => path.startsWith(tab.value)).at(-1);
  const tabs = tacho ? (
    <Segmented<string>
      value={tacho.value}
      onChange={(to) => go(to)}
      options={TACHO_TABS.map((tab) => ({ value: tab.value, label: tab.label() }))}
    />
  ) : path.startsWith('/objects/drivers') ? (
    <Segmented<string>
      value={path.startsWith(DRIVER_GROUPS) ? DRIVER_GROUPS : '/objects/drivers'}
      onChange={(to) => go(to)}
      options={[
        { value: '/objects/drivers', label: m.shell_nav_drivers() },
        { value: DRIVER_GROUPS, label: m.driverGroups_tab_groups() },
      ]}
    />
  ) : path.startsWith(ZONES) ? (
    <Segmented<string>
      value={path.startsWith(ZONE_GROUPS) ? ZONE_GROUPS : ZONES}
      onChange={(to) => go(to)}
      options={[
        { value: ZONES, label: m.common_term_zones() },
        { value: ZONE_GROUPS, label: m.objects_tab_zone_groups() },
      ]}
    />
  ) : units ? (
    <Segmented<string>
      value={units.value}
      onChange={(to) => go(to)}
      options={unitTabs.map((tab) => ({ value: tab.value, label: tab.label() }))}
    />
  ) : undefined;

  return (
    <Page icon={OBJECTS.icon} title={title} tabs={tabs}>
      <Outlet context={{ me } satisfies ObjectsContext} />
    </Page>
  );
}

interface ObjectsContext {
  me: Me;
}

export function useMe(): Me {
  return useOutletContext<ObjectsContext>().me;
}
