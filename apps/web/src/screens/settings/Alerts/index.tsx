// Settings → Alerts: what turns device input into a task, a letter, a push or a pop-up. The list
// opens an alert in the window's own content pane; each alert has its own address inside Settings.
// Nothing is kept until Save, which sends the whole alert. Its switch turns it on or off at once.

import type { Alert, AlertBody, Alerts } from '@routly/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { can } from '@/access';
import { api, type People, type Settings, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { unitsLabel } from '@/components/domain/UnitsField';
import { History, Plus, TriangleExclamationPoint } from '@/components/icons';
import { Link, useGo, useMove } from '@/components/nav';
import { buttonStyles } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, FailedState, Skeleton } from '@/components/ui/feedback';
import { SwitchTrack } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { ActionRow, SectionRows } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { useUnitGroups } from '@/domain/unitGroups';
import { ago } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { isFromList, markFromList, templateIdOf, templateListHref, templatePath } from '../paths';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { blank, bodyOf, draftOf, toggleBody } from './draft';
import { conditionText, type Draft } from './model';
import { AlertPanel } from './panel';
import { usePlaces } from './zone';

const stamp = (d: Draft | null) => JSON.stringify(d);

export function AlertsSettings() {
  const me = useMe();
  const mayWrite = can(me, 'alerts.write');
  const go = useGo();
  const move = useMove();
  const location = useLocation();
  const { data, error: failed, reload } = useLoad<Alerts>('/alerts');
  const { data: fleet, error: noUnits } = useLoad<Units>('/vehicles');
  const { data: people, error: noPeople } = useLoad<People>('/users');
  const { data: settings, error: noSettings } = useLoad<Settings>('/settings');
  const { groups, error: noUnitGroups } = useUnitGroups();
  const { names: places, error: noPlaces } = usePlaces();
  const { send, busy, error } = useSend();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [opened, setOpened] = useState<Draft | null>(null);
  const editRef = useRef<Draft | null>(null);
  editRef.current = edit;
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const alerts = data?.alerts ?? null;
  const units = fleet?.vehicles ?? [];
  const routeId = templateIdOf(location.pathname, 'alerts');
  const listHref = templateListHref('alerts', location.search);
  const back = () =>
    isFromList(location.state)
      ? move(-1)
      : move(listHref, { replace: true, state: location.state });
  const goItem = (id: string) =>
    move(templatePath('alerts', id) + location.search, {
      state: markFromList(location.state),
    });
  // Counts what the editor was opened with, so a late answer leaves a newer editor alone.
  const opening = useRef(0);
  const show = useCallback((next: Draft | null) => {
    opening.current += 1;
    editRef.current = next;
    setEdit(next);
    setOpened(next);
  }, []);

  useEffect(() => {
    if (routeId === null) {
      if (editRef.current !== null) show(null);
      return;
    }
    if (routeId === 'new') {
      if (!editRef.current || editRef.current.id !== null) show(blank(me.id));
      return;
    }
    if (editRef.current?.id === routeId) return;
    if (!alerts) return;
    const found = alerts.find((a) => a.id === routeId);
    if (found) show(draftOf(found));
    else move(listHref, { replace: true, state: location.state });
  }, [routeId, alerts, listHref, move, location.state, show, me.id]);

  const shown = alerts?.filter((a) => !q || a.name.toLowerCase().includes(q));
  const problem = error ?? failed ?? noUnits ?? noPeople ?? noSettings ?? noUnitGroups ?? noPlaces;

  const keep = (id: string | null, body: AlertBody) =>
    send(() => (id ? api.put<Alert>(`/alerts/${id}`, body) : api.post<Alert>('/alerts', body)));

  const save = async () => {
    const body = edit && bodyOf(edit, places);
    if (!body || !edit) return;
    const at = opening.current;
    const wasNew = !edit.id;
    const kept = await keep(edit.id, body);
    reload();
    if (!kept || at !== opening.current) return;
    const saved = draftOf(kept);
    // What was changed while the save was out stays in the editor, under the id it now has.
    const now = editRef.current;
    const next = now === edit || !now ? saved : { ...now, id: saved.id };
    editRef.current = next;
    setEdit(next);
    setOpened(saved);
    if (wasNew)
      move(templatePath('alerts', kept.id) + location.search, {
        replace: true,
        state: location.state,
      });
  };

  const toggle = async (alert: Alert) => {
    const kept = await keep(alert.id, toggleBody(alert));
    reload();
    if (!kept) return;
    // The open editor takes the switch too, or its Save would set the old one back.
    const flip = (d: Draft | null) => (d?.id === kept.id ? { ...d, enabled: kept.enabled } : d);
    setEdit((now) => {
      const next = flip(now);
      editRef.current = next;
      return next;
    });
    setOpened(flip);
  };

  const remove = async (id: string | null) => {
    const at = opening.current;
    const gone = await send(async () => {
      await api.del(`/alerts/${id}`);
      return true;
    });
    reload();
    if (gone && at === opening.current) {
      show(null);
      back();
    }
  };

  const columns: Column<Alert>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (a) => (
        <span className="block max-w-48 truncate font-medium" title={a.name}>
          {a.name}
        </span>
      ),
      sort: (a) => a.name,
    },
    {
      key: 'units',
      header: m.common_term_units(),
      hide: 'md',
      cell: (a) => (
        <span className="text-muted-foreground">{unitsLabel(units, groups ?? [], a.units)}</span>
      ),
    },
    {
      key: 'condition',
      header: m.settings_table_condition(),
      hide: 'sm',
      cell: (a) => (
        <span className="text-muted-foreground">
          {conditionText(a.trigger, a.timing, a.edges, places)}
        </span>
      ),
    },
    {
      key: 'fired',
      header: m.settings_table_last_fired(),
      hide: 'sm',
      sort: (a) => a.lastFiredAt,
      cell: (a) => (
        <span className="text-muted-foreground tabular-nums">
          {a.lastFiredAt ? ago(a.lastFiredAt) : m.settings_text_never()}
        </span>
      ),
    },
    {
      key: 'on',
      header: m.common_badge_on(),
      align: 'right',
      cell: (a) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside takes the keyboard.
        <label
          onClick={(e) => e.stopPropagation()}
          className={mayWrite ? 'inline-flex cursor-pointer' : 'inline-flex cursor-not-allowed'}
        >
          <input
            type="checkbox"
            className="peer sr-only"
            aria-label={a.name}
            checked={a.enabled}
            disabled={!mayWrite || busy}
            onChange={() => void toggle(a)}
          />
          <SwitchTrack checked={a.enabled} disabled={!mayWrite} />
        </label>
      ),
    },
  ];

  if (routeId === null)
    return (
      <>
        <SectionHead />
        <Problem error={problem} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <FindBar
                placeholder={m.settings_field_search_alerts()}
                chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
                picks={[]}
                onText={(text) => set('q', text)}
              />
            </div>
            <Link to="/log/alerts" className={buttonStyles('ghost', 'md', 'shrink-0')}>
              {m.settings_button_view_alert_log()}
            </Link>
          </div>
          <Card className="overflow-hidden p-0">
            <DataTable
              rows={shown}
              loading={!alerts && !failed}
              columns={columns}
              active={null}
              onRowClick={(a) => {
                show(draftOf(a));
                goItem(a.id);
              }}
              empty={
                <EmptyState
                  icon={<TriangleExclamationPoint />}
                  title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_alerts()}
                />
              }
            />
            {mayWrite ? (
              <SectionRows className="grid-cols-[minmax(0,1fr)]">
                <ActionRow
                  icon={Plus}
                  label={m.settings_button_new_alert()}
                  onClick={() => {
                    show(blank(me.id));
                    goItem('new');
                  }}
                />
              </SectionRows>
            ) : null}
          </Card>
        </div>
      </>
    );

  const draft = edit && (routeId === 'new' ? edit.id === null : edit.id === routeId) ? edit : null;
  if (!draft)
    return problem ? (
      <FailedState title={m.common_error_unreachable()} error={problem} onRetry={reload} />
    ) : (
      <div className="flex min-h-full flex-col gap-3">
        <Skeleton className="h-64 w-full" />
      </div>
    );

  return (
    <div className="flex min-h-full flex-col gap-3">
      <Problem error={problem} />
      <AlertPanel
        flat
        edit={draft}
        people={people?.users ?? []}
        units={units}
        groups={groups ?? []}
        eventTypes={settings?.eventTypes ?? []}
        mailConfigured={settings?.mail.configured}
        mayWrite={mayWrite}
        busy={busy}
        dirty={stamp(draft) !== stamp(opened)}
        onChange={(patch) => setEdit({ ...draft, ...patch })}
        onClose={back}
        onSave={() => void save()}
        onDelete={() => void remove(draft.id)}
        items={
          draft.id
            ? [
                {
                  label: m.settings_menu_alert_log(),
                  icon: <History />,
                  onSelect: () => void go(`/log/alerts?alert=${draft.id}`),
                },
              ]
            : []
        }
      />
    </div>
  );
}
