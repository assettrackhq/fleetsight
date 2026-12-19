// Log is a few pages, as Objects and Settings are: the sidebar picks which and the Outlet renders
// it. Each page reads `me` off the outlet context, and a gated page typed by a role without it
// lands back on the console root, as the settings shell does for its own gated pages.
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { can } from '@/access';
import type { Me } from '@/api';
import { LOG } from '@/app/nav';
import { History } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { m } from '@/paraglide/messages.js';

export function LogShell({ me }: { me: Me }) {
  const pathname = useLocation().pathname.toLowerCase();
  const page = LOG.pages?.find((p) => pathname.startsWith(p.to));
  const title = page?.label ?? m.shell_nav_log();

  // The sidebar hides a page the role may not open; a typed address lands on the root.
  if (page?.may && !can(me, page.may)) return <Navigate to="/" replace />;

  return (
    <Page icon={History} title={title}>
      <Outlet context={{ me } satisfies LogContext} />
    </Page>
  );
}

interface LogContext {
  me: Me;
}

export function useMe(): Me {
  return useOutletContext<LogContext>().me;
}
