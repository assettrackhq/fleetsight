// Settings is seven pages, not one long scroll: the sidebar picks which, the Outlet renders it.
// Every section reads `me` off the outlet context, because every one of them is role-gated.
import { Outlet, useLocation, useOutletContext } from 'react-router-dom';
import type { Me } from '@/api';
import { SETTINGS } from '@/app/nav';
import { Sliders } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { m } from '@/paraglide/messages.js';

export function SettingsShell({ me }: { me: Me }) {
  const { pathname } = useLocation();
  // The sidebar picks the section; the heading names it.
  const title =
    SETTINGS.pages?.find((p) => (p.end ? pathname === p.to : pathname.startsWith(p.to)))?.label ??
    m.common_term_settings();

  return (
    <Page icon={Sliders} title={title}>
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
