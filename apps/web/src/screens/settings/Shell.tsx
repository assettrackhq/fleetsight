// Settings is seven pages, not one long scroll: the sidebar picks which, the Outlet renders it.
// Every section reads `me` off the outlet context, because every one of them is role-gated.
import { Outlet, useLocation, useOutletContext } from 'react-router-dom';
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
  const { pathname } = useLocation();
  const go = useGo();
  // The sidebar picks the section; the heading names it.
  const title =
    SETTINGS.pages?.find((p) => (p.end ? pathname === p.to : pathname.startsWith(p.to)))?.label ??
    m.common_term_settings();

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
