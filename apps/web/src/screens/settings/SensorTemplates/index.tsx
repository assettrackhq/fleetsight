// Settings → Sensor templates: the named sensor sets units follow. The list opens a template in the
// window's own content pane, where its name, entries and deletion are kept; a new one starts empty
// or from a unit's sensors. Each item has its own address inside Settings.

import type { Channel, SensorDefs, SensorTemplate, SensorTemplates } from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { can } from '@/access';
import { api, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Gauge, Plus } from '@/components/icons';
import { useMove } from '@/components/nav';
import { Card } from '@/components/ui/card';
import { EmptyState, FailedState, Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ActionRow, SectionRows } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { isFromList, markFromList, templateIdOf, templateListHref, templatePath } from '../paths';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { type CreateTrigger, NewTemplatePanel } from './new';
import { TemplatePanel } from './panel';

const PATH = '/sensor-templates';

/** Whether a just-created template's state is stale; the /new address still awaits the transition. */
export const leftArrival = (routeId: string | null, id: string) =>
  routeId !== 'new' && routeId !== id;

export function SensorTemplatesSettings() {
  const me = useMe();
  const mayWrite = can(me, 'sensors.write');
  const location = useLocation();
  const move = useMove();
  const { data, error: failed, reload } = useLoad<SensorTemplates>(PATH);
  const { data: units, error: unitsError } = useLoad<Units>('/vehicles');
  const fleet = units?.vehicles ?? [];
  // Every unit has the same system sensors: any one unit's list names them, and its parameters are
  // what a formula is offered.
  const first = fleet[0]?.id;
  const { data: config, error: configError } = useLoad<SensorDefs>(
    first ? `/vehicles/${first}/sensors/config` : null,
  );
  const system = (config?.sensors ?? []).filter((s) => s.type === 'system');
  const channels = fleet.reduce<Channel[]>(
    (most, u) => (u.channels.length > most.length ? u.channels : most),
    [],
  );
  const { send, ask, error } = useSend();
  const { params, set } = useUrlFilters();
  const typed = params.get('q');
  const q = typed?.toLowerCase();
  const templates = data?.templates;
  const shown = templates?.filter((t) => !q || t.name.toLowerCase().includes(q));
  const routeId = templateIdOf(location.pathname, 'sensors');
  const listHref = templateListHref('sensors', location.search);
  const back = () =>
    isFromList(location.state)
      ? move(-1)
      : move(listHref, { replace: true, state: location.state });
  const open = (id: string) =>
    move(templatePath('sensors', id) + location.search, {
      state: markFromList(location.state),
    });
  // Just made: its reload may not have answered yet, so an absent row is not sent back to the list.
  const fresh = useRef<string | null>(null);
  const [created, setCreated] = useState<SensorTemplate | null>(null);
  const [arrived, setArrived] = useState<{ id: string; trigger: CreateTrigger } | null>(null);
  const listed = routeId && routeId !== 'new' ? templates?.find((t) => t.id === routeId) : null;
  const template = listed ?? (created?.id === routeId ? created : null);
  const problem = error ?? failed ?? unitsError ?? configError;

  useEffect(() => {
    if (!routeId || routeId === 'new' || !templates) return;
    if (templates.some((t) => t.id === routeId)) {
      fresh.current = null;
      return;
    }
    if (fresh.current === routeId) return;
    move(listHref, { replace: true, state: location.state });
  }, [routeId, templates, listHref, move, location.state]);

  // The move to the new template's address is a transition: it commits after the creation state,
  // so while the address is still /new the arrival is on its way and has not been left behind.
  useEffect(() => {
    if (created && leftArrival(routeId, created.id)) setCreated(null);
    if (arrived && leftArrival(routeId, arrived.id)) setArrived(null);
  }, [routeId, created, arrived]);

  const write = async <T,>(run: () => Promise<T>) => {
    const done = await send(run);
    reload();
    return done;
  };

  const columns: Column<SensorTemplate>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (t) => <span className="font-medium">{t.name}</span>,
    },
    {
      key: 'units',
      header: m.common_term_units(),
      align: 'right',
      cell: (t) => <span className="tabular-nums">{t.units}</span>,
    },
  ];

  if (routeId === null)
    return (
      <>
        <SectionHead />
        <Problem error={problem} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <FindBar
            placeholder={m.settings_field_search_templates()}
            chips={typed ? [{ key: 'q', label: typed, onRemove: () => set('q', null) }] : []}
            picks={[]}
            onText={(text) => set('q', text)}
          />
          <Card className="overflow-hidden p-0">
            <DataTable
              rows={shown}
              loading={!templates && !failed}
              columns={columns}
              active={null}
              onRowClick={(t) => open(t.id)}
              empty={
                <EmptyState
                  icon={<Gauge />}
                  title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_templates()}
                />
              }
            />
            {mayWrite ? (
              <SectionRows className="grid-cols-[minmax(0,1fr)]">
                <ActionRow
                  icon={Plus}
                  label={m.settings_button_new_template()}
                  onClick={() => open('new')}
                />
              </SectionRows>
            ) : null}
          </Card>
        </div>
      </>
    );

  if (routeId === 'new')
    return (
      <div className="flex min-h-full flex-col gap-3">
        <Problem error={problem} />
        <NewTemplatePanel
          flat
          units={fleet}
          onClose={back}
          onCreated={(made, trigger) => {
            fresh.current = made.id;
            setCreated(made);
            setArrived({ id: made.id, trigger });
            reload();
            move(templatePath('sensors', made.id) + location.search, {
              replace: true,
              state: location.state,
            });
          }}
        />
      </div>
    );

  if (!template)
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
      <TemplatePanel
        flat
        key={template.id}
        template={template}
        initialEntries={created?.id === template.id ? created.entries : undefined}
        autoFocusName={arrived?.id === template.id && arrived.trigger !== 'add'}
        openAdd={arrived?.id === template.id && arrived.trigger === 'add'}
        system={system}
        parameters={config?.parameters ?? []}
        channels={channels}
        mayWrite={mayWrite}
        onClose={back}
        onRename={async (name) => {
          await ask(() => api.patch(`${PATH}/${template.id}`, { name }));
          reload();
        }}
        onDelete={async () => {
          if (await write(() => api.del(`${PATH}/${template.id}`))) back();
        }}
        onApplied={reload}
      />
    </div>
  );
}
