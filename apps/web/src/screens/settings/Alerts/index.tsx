// Settings → Alerts: what turns device input into a task, a letter, a push or a pop-up. The list
// opens an alert beside it; nothing is kept until Save, which sends the whole alert. Its switch
// turns it on or off at once. An install starts with none.

import type { Alert, AlertBody, Alerts } from '@fleetsight-core/contract';
import { useEffect, useState } from 'react';
import { can } from '@/access';
import { api, type People, type Settings, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { unitsLabel } from '@/components/domain/UnitsField';
import { History, TriangleExclamationPoint } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { useGo } from '@/components/nav';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { SwitchTrack } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useUnitGroups } from '@/domain/unitGroups';
import { ago } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { blank, bodyOf, conditionText, type Draft, draftOf } from './model';
import { AlertPanel } from './panel';
import { usePlaces } from './zone';

const stamp = (d: Draft | null) => JSON.stringify(d);

export function AlertsSettings() {
  const me = useMe();
  const mayWrite = can(me, 'alerts.write');
  const go = useGo();
  const { data, error: failed, reload } = useLoad<Alerts>('/alerts');
  const { data: fleet } = useLoad<Units>('/vehicles');
  const { data: people } = useLoad<People>('/users');
  const { data: settings } = useLoad<Settings>('/settings');
  const { groups } = useUnitGroups();
  const places = usePlaces().names;
  const { send, busy, error } = useSend();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [opened, setOpened] = useState<Draft | null>(null);
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const alerts = data?.alerts ?? null;
  const units = fleet?.vehicles ?? [];
  const open = (next: Draft | null) => {
    setEdit(next);
    setOpened(next);
  };
  // A unit's page links here with the alert to open.
  const asked = params.get('open');
  useEffect(() => {
    if (!asked || !alerts) return;
    const found = alerts.find((a) => a.id === asked);
    if (found) {
      setEdit(draftOf(found));
      setOpened(draftOf(found));
    }
    set('open', null);
  }, [asked, alerts, set]);
  const shown = alerts?.filter((a) => !q || a.name.toLowerCase().includes(q));

  const keep = (id: string | null, body: AlertBody) =>
    send(() => (id ? api.put<Alert>(`/alerts/${id}`, body) : api.post<Alert>('/alerts', body)));

  const save = async () => {
    const body = edit && bodyOf(edit);
    if (!body) return;
    const kept = await keep(edit.id, body);
    reload();
    if (kept) open(draftOf(kept));
  };

  const toggle = async (alert: Alert) => {
    const body = bodyOf({ ...draftOf(alert), enabled: !alert.enabled });
    if (body) await keep(alert.id, body);
    reload();
  };

  const columns: Column<Alert>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (a) => <span className="font-medium">{a.name}</span>,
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

  return (
    <>
      <Problem error={error ?? failed} />
      <SplitView
        editor
        aside={
          edit ? (
            <AlertPanel
              key={edit.id ?? 'new'}
              edit={edit}
              people={people?.users ?? []}
              units={units}
              groups={groups ?? []}
              eventTypes={settings?.eventTypes ?? []}
              mayWrite={mayWrite}
              busy={busy}
              ready={bodyOf(edit) !== null}
              dirty={stamp(edit) !== stamp(opened)}
              onChange={(patch) => setEdit({ ...edit, ...patch })}
              onClose={() => open(null)}
              onSave={() => void save()}
              onDelete={async () => {
                await send(() => api.del(`/alerts/${edit.id}`));
                reload();
                open(null);
              }}
              items={
                edit.id
                  ? [
                      {
                        label: m.settings_tab_firings(),
                        icon: <History />,
                        onSelect: () => void go(`/settings/alerts/firings?alert=${edit.id}`),
                      },
                    ]
                  : []
              }
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <FindBar
            placeholder={m.settings_field_search_alerts()}
            chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
            picks={[]}
            onText={(text) => set('q', text)}
            {...(mayWrite
              ? { create: { label: m.settings_button_new_alert(), onSelect: () => open(blank()) } }
              : {})}
          />
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={shown}
              loading={!alerts}
              columns={columns}
              active={edit?.id ?? null}
              onRowClick={(a) => open(draftOf(a))}
              empty={
                <EmptyState
                  icon={<TriangleExclamationPoint />}
                  title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_alerts()}
                />
              }
            />
          </Card>
        </div>
      </SplitView>
    </>
  );
}
