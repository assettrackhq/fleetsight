// Objects is a few pages, as Settings is: the sidebar picks which, the Outlet renders it, and every
// page reads `me` off the outlet context. Zones holds its groups as a second tab, its own address,
// and Tachograph its four views the same way.
import { Outlet, useLocation, useOutletContext } from 'react-router-dom';
import type { Me } from '@/api';
import { OBJECTS } from '@/app/nav';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Segmented } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';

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
  const go = useGo();
  const title = OBJECTS.pages?.find((p) => pathname.startsWith(p.to))?.label ?? OBJECTS.label;
  const tacho = TACHO_TABS.filter((tab) => pathname.startsWith(tab.value)).at(-1);
  const tabs = tacho ? (
    <Segmented<string>
      value={tacho.value}
      onChange={(to) => go(to)}
      options={TACHO_TABS.map((tab) => ({ value: tab.value, label: tab.label() }))}
    />
  ) : pathname.startsWith(ZONES) ? (
    <Segmented<string>
      value={pathname.startsWith(ZONE_GROUPS) ? ZONE_GROUPS : ZONES}
      onChange={(to) => go(to)}
      options={[
        { value: ZONES, label: m.common_term_zones() },
        { value: ZONE_GROUPS, label: m.objects_tab_zone_groups() },
      ]}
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
