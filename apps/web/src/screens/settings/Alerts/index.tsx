// Settings → Alerts: what turns device input into a task, a letter, a push or a pop-up. The list
// opens an alert beside it; nothing is kept until Save, which sends the whole alert. Its switch
// turns it on or off at once. An install starts with none.

import type { Alert, AlertBody, Alerts } from '@fleetsight/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import { api, type People, type Settings, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { unitsLabel } from '@/components/domain/UnitsField';
import { History, Plus, TriangleExclamationPoint } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Link, useGo } from '@/components/nav';
import { Button, buttonStyles } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { SwitchTrack } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useUnitGroups } from '@/domain/unitGroups';
import { ago } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from '../SectionHead';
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
  const { data: fleet, error: noUnits } = useLoad<Units>('/vehicles');
  const { data: people, error: noPeople } = useLoad<People>('/users');
  const { data: settings, error: noSettings } = useLoad<Settings>('/settings');
  const { groups, error: noUnitGroups } = useUnitGroups();
  const { names: places, error: noPlaces } = usePlaces();
  const { send, busy, error } = useSend();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [opened, setOpened] = useState<Draft | null>(null);
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const alerts = data?.alerts ?? null;
  const units = fleet?.vehicles ?? [];
  // Counts what the panel was opened with, so a late answer leaves a newer panel alone.
  const opening = useRef(0);
  const open = useCallback((next: Draft | null) => {
    opening.current += 1;
    setEdit(next);
    setOpened(next);
  }, []);
  // A unit's page links here with the alert to open.
  const asked = params.get('open');
  useEffect(() => {
    if (!asked || !alerts) return;
    const found = alerts.find((a) => a.id === asked);
    if (found) open(draftOf(found));
    set('open', null);
  }, [asked, alerts, set, open]);
  const shown = alerts?.filter((a) => !q || a.name.toLowerCase().includes(q));

  const keep = (id: string | null, body: AlertBody) =>
    send(() => (id ? api.put<Alert>(`/alerts/${id}`, body) : api.post<Alert>('/alerts', body)));

  const save = async () => {
    const body = edit && bodyOf(edit);
    if (!body) return;
    const at = opening.current;
    const kept = await keep(edit.id, body);
    reload();
    if (!kept || at !== opening.current) return;
    const saved = draftOf(kept);
    // What was changed while the save was out stays in the editor, under the id it now has.
    setEdit((now) => (now === edit || !now ? saved : { ...now, id: saved.id }));
    setOpened(saved);
  };

  const toggle = async (alert: Alert) => {
    const body = bodyOf({ ...draftOf(alert), enabled: !alert.enabled });
    // An alert that cannot be saved as it stands, such as one whose last zone is gone, opens
    // instead: a switch that does nothing explains nothing.
    if (!body) return open(draftOf(alert));
    const kept = await keep(alert.id, body);
    reload();
    if (!kept) return;
    // The open editor takes the switch too, or its Save would set the old one back.
    const flip = (d: Draft | null) => (d?.id === kept.id ? { ...d, enabled: kept.enabled } : d);
    setEdit(flip);
    setOpened(flip);
  };

  const remove = async (id: string | null) => {
    const at = opening.current;
    const gone = await send(async () => {
      await api.del(`/alerts/${id}`);
      return true;
    });
    reload();
    if (gone && at === opening.current) open(null);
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
      <SectionHead
        actions={
          <>
            <Link to="/log/alerts" className={buttonStyles('outline')}>
              {m.settings_button_view_alert_log()}
            </Link>
            {mayWrite ? (
              <Button variant="primary" onClick={() => open(blank())}>
                <Plus className="size-4" /> {m.settings_button_new_alert()}
              </Button>
            ) : null}
          </>
        }
      />
      <Problem
        error={error ?? failed ?? noUnits ?? noPeople ?? noSettings ?? noUnitGroups ?? noPlaces}
      />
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
              onDelete={() => remove(edit.id)}
              items={
                edit.id
                  ? [
                      {
                        label: m.settings_menu_alert_log(),
                        icon: <History />,
                        onSelect: () => void go(`/log/alerts?alert=${edit.id}`),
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
          />
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={shown}
              loading={!alerts && !failed}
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
