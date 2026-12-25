import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { can } from '@/access';
import type { People, Settings, TimeAlerts } from '@/api';
import { useLoad } from '@/api';
import { Clock, History, Plus } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { useMove } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ActionRow, SectionRows } from '@/components/ui/setting-rows';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { isFromList, markFromList, templateIdOf, templateListHref, templatePath } from '../paths';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { TimeAlertHistory } from './history';
import { nextDate } from './labels';
import { TimeAlertPanel } from './panel';

export function TimeAlertsSettings() {
  const me = useMe();
  const mayWrite = can(me, 'alerts.write');
  const location = useLocation();
  const move = useMove();
  const { params } = useUrlFilters();
  const id = templateIdOf(location.pathname, 'timeAlerts');
  const { data, loading, error, reload } = useLoad<TimeAlerts>('/time-alerts');
  const { data: people, error: noPeople } = useLoad<People>('/users');
  const { data: settings, error: noSettings } = useLoad<Settings>('/settings');
  const history = params.get('history') === '1';
  const list = templateListHref('timeAlerts', location.search);
  const historyPath = `${list}${location.search ? '&' : '?'}history=1`;
  useEffect(() => {
    if (data && id && id !== 'new' && !data.alerts.some((one) => one.id === id)) {
      move(list, { replace: true, state: location.state });
    }
  }, [data, id, move, location.state, list]);
  const close = () =>
    isFromList(location.state) ? move(-1) : move(list, { replace: true, state: location.state });
  const open = (id: string) =>
    move(templatePath('timeAlerts', id) + location.search, { state: markFromList(location.state) });
  const shown =
    data && location.pathname !== list && id && id !== 'new'
      ? data.alerts.find((one) => one.id === id)
      : null;
  const actions = (
    <>
      <Button
        size="sm"
        icon={<History />}
        aria-pressed={history}
        onClick={() => move(historyPath, { state: location.state })}
      >
        {m.timealerts_button_history()}
      </Button>
      {mayWrite && !history ? (
        <Button size="sm" variant="accent" icon={<Plus />} onClick={() => open('new')}>
          {m.timealerts_button_add()}
        </Button>
      ) : null}
    </>
  );
  return (
    <FlatHost value>
      <SectionHead actions={actions} />
      <Problem error={error ?? noPeople ?? noSettings} />
      {!data && (error ?? noPeople ?? noSettings) ? null : history ? (
        <TimeAlertHistory alertId={shown?.id ?? null} mayWrite={mayWrite} />
      ) : id === 'new' || shown ? (
        <TimeAlertPanel
          key={id}
          alert={shown ?? null}
          people={people?.users ?? []}
          settings={settings ?? null}
          mayWrite={mayWrite}
          onSaved={() => {
            reload();
            close();
          }}
          onClose={close}
        />
      ) : (
        <div className="grid min-w-0 gap-4">
          <SectionRows>
            {loading && !data ? <Skeleton className="mx-4 h-row" /> : null}
            {data?.alerts.map((alert) => (
              <ActionRow
                key={alert.id}
                icon={Clock}
                label={alert.name}
                value={
                  <span>
                    {alert.wallTime} · {m.timealerts_text_day_count({ count: alert.days.length })} ·{' '}
                    {alert.enabled ? m.timealerts_status_active() : m.timealerts_status_paused()}
                    {alert.nextAt ? ` · ${nextDate(alert.nextAt, alert.zone)}` : ''}
                  </span>
                }
                onClick={() => open(alert.id)}
              />
            ))}
          </SectionRows>
          {data?.alerts.length === 0 ? (
            <EmptyState icon={<Clock />} title={m.timealerts_empty_alerts()} />
          ) : null}
        </div>
      )}
    </FlatHost>
  );
}
