// The settings pages' frame: the sidebar picks the section and the Outlet renders it, with `me` on
// its context for the sections' role gates.
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { can } from '@/access';
import type { Me } from '@/api';
import { SETTINGS } from '@/app/nav';
import { Sliders } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Segmented } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';

const ALERTS = '/settings/alerts';
const FIRINGS = '/settings/alerts/firings';

export function SettingsShell({ me }: { me: Me }) {
  // Lower-cased, since the router matches /settings/Keys as /settings/keys and so must the gate.
  const pathname = useLocation().pathname.toLowerCase();
  const go = useGo();
  // The sidebar picks the section; the heading names it.
  const page = SETTINGS.pages?.find((p) => (p.end ? pathname === p.to : pathname.startsWith(p.to)));
  const title = page?.label ?? m.common_term_settings();

  // Alerts holds its firings as a second tab, its own address.
  const tabs = pathname.startsWith(ALERTS) ? (
    <Segmented<string>
      value={pathname.startsWith(FIRINGS) ? FIRINGS : ALERTS}
      onChange={(to) => go(to)}
      options={[
        { value: ALERTS, label: m.shell_nav_alerts() },
        { value: FIRINGS, label: m.settings_tab_firings() },
      ]}
    />
  ) : undefined;

  // The sidebar hides a page the role may not open; a typed address lands on General.
  if (page?.may && !can(me, page.may)) return <Navigate to="/settings" replace />;

  return (
    <Page icon={Sliders} title={title} tabs={tabs}>
      <Outlet context={{ me } satisfies SettingsContext} />
    </Page>
  );
}

export interface SettingsContext {
  me: Me;
}

export function useMe(): Me {
  return useOutletContext<SettingsContext>().me;
}
