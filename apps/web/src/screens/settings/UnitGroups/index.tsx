// Settings → Unit groups: the named sets of units that scopes, reports and agents read. The list
// opens a group beside it; its name, members and deletion are kept there.

import { useState } from 'react';
import { can } from '@/access';
import { type UnitGroup, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Boxes } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useUnitGroups } from '@/domain/unitGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { GroupPanel } from './panel';

/** Past this many names a row's preview stops and counts the rest. */
const PREVIEW = 3;

export function UnitGroupsSettings() {
  const me = useMe();
  const mayWrite = can(me, 'settings.write');
  const { data: units } = useLoad<Units>('/vehicles');
  const { groups, error: failed, create, update, remove } = useUnitGroups();
  const { send, busy, error } = useSend();
  const [open, setOpen] = useState<string | null>(null);
  const fleet = units?.vehicles ?? [];
  const nameOf = (id: string) => fleet.find((u) => u.id === id)?.name ?? '';
  const group = groups?.find((one) => one.id === open) ?? null;
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const shown = groups?.filter((one) => !q || one.name.toLowerCase().includes(q));

  const [making, setMaking] = useState(false);
  const start = () => {
    setOpen(null);
    setMaking(true);
  };

  const columns: Column<UnitGroup>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (one) => <span className="font-medium">{one.name}</span>,
    },
    {
      key: 'count',
      header: m.common_term_units(),
      align: 'right',
      cell: (one) => <span className="tabular-nums">{one.unitIds.length}</span>,
    },
    {
      key: 'members',
      header: m.settings_table_members(),
      hide: 'md',
      cell: (one) => {
        const names = one.unitIds.slice(0, PREVIEW).map(nameOf).filter(Boolean);
        const more = one.unitIds.length - names.length;
        return (
          <span className="text-muted-foreground">
            {[...names, ...(more > 0 ? [m.common_text_more({ count: more })] : [])].join(', ') ||
              '—'}
          </span>
        );
      },
    },
  ];

  return (
    <>
      <Problem error={error ?? failed} />
      <SplitView
        editor
        aside={
          making ? (
            <GroupPanel
              key="new"
              group={{ name: '', unitIds: [] }}
              units={fleet}
              mayWrite={mayWrite}
              busy={busy}
              onClose={() => setMaking(false)}
              onUpdate={async () => undefined}
              onDelete={async () => undefined}
              onCreate={async (draft) => {
                const made = await send(() => create(draft));
                if (made) {
                  setMaking(false);
                  setOpen(made.id);
                }
              }}
            />
          ) : group ? (
            <GroupPanel
              key={group.id}
              group={group}
              units={fleet}
              mayWrite={mayWrite}
              onClose={() => setOpen(null)}
              onUpdate={(patch) => send(() => update(group.id, patch))}
              onDelete={async () => {
                await send(() => remove(group.id));
                setOpen(null);
              }}
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <FindBar
            placeholder={m.settings_field_search_groups()}
            chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
            picks={[]}
            onText={(text) => set('q', text)}
            {...(mayWrite
              ? { create: { label: m.settings_button_new_group(), onSelect: start } }
              : {})}
          />
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={shown}
              loading={!groups}
              columns={columns}
              active={open}
              onRowClick={(one) => {
                setMaking(false);
                setOpen(one.id);
              }}
              empty={
                <EmptyState
                  icon={<Boxes />}
                  title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_unit_groups()}
                />
              }
            />
          </Card>
        </div>
      </SplitView>
    </>
  );
}
