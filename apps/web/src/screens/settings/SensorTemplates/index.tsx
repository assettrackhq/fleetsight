// Settings → Sensor templates: the named sensor sets units follow. The list opens a template beside
// it, where its name, entries and deletion are kept; a new one starts empty or from a unit's sensors.

import type {
  Channel,
  SensorDefs,
  SensorTemplate,
  SensorTemplateBody,
  SensorTemplates,
} from '@fleetsight/contract';
import { useState } from 'react';
import { can } from '@/access';
import { api, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Gauge, Plus } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { NewTemplatePanel } from './new';
import { TemplatePanel } from './panel';

const PATH = '/sensor-templates';

export function SensorTemplatesSettings() {
  const me = useMe();
  const mayWrite = can(me, 'sensors.write');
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
  const { send, busy, error } = useSend();
  const { params, set } = useUrlFilters();
  // The template open lives in the address, so a unit's template sensor can link to it.
  const open = params.get('open');
  const setOpen = (id: string | null) => set('open', id);
  const [making, setMaking] = useState(false);
  const typed = params.get('q');
  const q = typed?.toLowerCase();
  const templates = data?.templates;
  const shown = templates?.filter((t) => !q || t.name.toLowerCase().includes(q));
  const template = templates?.find((t) => t.id === open) ?? null;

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

  return (
    <>
      <SectionHead
        actions={
          mayWrite ? (
            <Button
              variant="primary"
              onClick={() => {
                setOpen(null);
                setMaking(true);
              }}
            >
              <Plus className="size-4" /> {m.settings_button_new_template()}
            </Button>
          ) : undefined
        }
      />
      <Problem error={error ?? failed ?? unitsError ?? configError} />
      <SplitView
        editor
        aside={
          making ? (
            <NewTemplatePanel
              key="new"
              units={fleet}
              busy={busy}
              onClose={() => setMaking(false)}
              onCreate={async (body) => {
                const made = await write(() =>
                  api.post<SensorTemplate>(PATH, body satisfies SensorTemplateBody),
                );
                if (made) {
                  setMaking(false);
                  setOpen(made.id);
                }
              }}
            />
          ) : template ? (
            <TemplatePanel
              key={template.id}
              template={template}
              system={system}
              parameters={config?.parameters ?? []}
              channels={channels}
              mayWrite={mayWrite}
              onClose={() => setOpen(null)}
              onRename={(name) => write(() => api.patch(`${PATH}/${template.id}`, { name }))}
              onDelete={async () => {
                if (await write(() => api.del(`${PATH}/${template.id}`))) setOpen(null);
              }}
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <FindBar
            placeholder={m.settings_field_search_templates()}
            chips={typed ? [{ key: 'q', label: typed, onRemove: () => set('q', null) }] : []}
            picks={[]}
            onText={(text) => set('q', text)}
          />
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={shown}
              loading={!templates && !failed}
              columns={columns}
              active={open}
              onRowClick={(t) => {
                setMaking(false);
                setOpen(t.id);
              }}
              empty={
                <EmptyState
                  icon={<Gauge />}
                  title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_templates()}
                />
              }
            />
          </Card>
        </div>
      </SplitView>
    </>
  );
}
