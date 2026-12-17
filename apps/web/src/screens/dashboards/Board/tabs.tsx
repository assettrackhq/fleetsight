// Every dashboard as a tab across the toolbar, as a unit's views are. A bare
// /dashboards opens the one last looked at, or the first.

import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { type Dashboards, useLoad } from '@/api';
import { Tiles } from '@/components/icons';
import { Page } from '@/components/layout/Page';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { FailedState, Skeletons } from '@/components/ui/feedback';
import { TabStrip } from '@/components/ui/tabs';
import { readLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';

export const LAST_KEY = 'fs.dashboard';

/** The list comes newest-edited first; tabs keep the order they were made in, so a save moves none. */
const inOrder = (screens: Dashboards['dashboards']) =>
  [...screens].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

export function DashboardsHome() {
  const { data, error, reload } = useLoad<Dashboards>('/dashboards');
  const navigate = useGo();
  const { search } = useLocation();
  useEffect(() => {
    if (!data) return;
    const last = readLocal(LAST_KEY, '');
    const one = data.dashboards.find((d) => d.id === last) ?? inOrder(data.dashboards)[0];
    navigate(`/dashboards/${one?.id ?? 'new'}${search}`, { replace: true });
  }, [data, navigate, search]);
  if (!data && error)
    return (
      <Page icon={Tiles} title={m.common_term_dashboards()}>
        <FailedState title={m.common_error_unreachable()} error={error} onRetry={reload} />
      </Page>
    );
  return <Skeletons n={3} className="h-40" />;
}

export function DashboardTabs({
  screens,
  id,
  name,
}: {
  screens: Dashboards['dashboards'];
  id: string;
  /** The name a dashboard not kept yet shows on its own tab. */
  name: string;
}) {
  const navigate = useGo();
  const options = inOrder(screens).map((d) => ({ value: d.id, label: d.name || '—' }));
  if (id === 'new') options.push({ value: 'new', label: name || '—' });
  return (
    <>
      <TabStrip
        value={id}
        // Each dashboard opens on its own saved units and period, so the address's are left behind.
        onChange={(next) => {
          if (next !== id) navigate(`/dashboards/${next}`);
        }}
        options={options}
      />
      <Button variant="ghost" size="sm" onClick={() => navigate('/dashboards/templates')}>
        <Tiles className="size-4" /> {m.dashboards_title_templates()}
      </Button>
    </>
  );
}
