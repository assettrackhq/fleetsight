// Objects is a few pages, as Settings is: the sidebar picks which, the Outlet renders it, and every
// page reads `me` off the outlet context. Zones holds its groups as a second tab, its own address.
import { Outlet, useLocation, useOutletContext } from 'react-router-dom';
import type { Me } from '@/api';
import { OBJECTS } from '@/app/nav';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Segmented } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';

const ZONES = '/objects/zones';
const ZONE_GROUPS = '/objects/zones/groups';

export function ObjectsShell({ me }: { me: Me }) {
  const { pathname } = useLocation();
  const go = useGo();
  const title = OBJECTS.pages?.find((p) => pathname.startsWith(p.to))?.label ?? OBJECTS.label;
  const tabs = pathname.startsWith(ZONES) ? (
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
