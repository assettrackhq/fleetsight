// Objects → Unit groups: the named sets of units that scopes, zones, reports and agents read. The
// list opens a group beside it, and the fleet takes the list's place, each unit ticked when it is a
// member; a tick is kept at once.

import { useState } from 'react';
import { can } from '@/access';
import { type Unit, type UnitGroup, type Units, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Boxes, VehicleFront } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useUnitGroups } from '@/domain/unitGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { GroupPanel, Members } from '../groups';
import { useMe } from '../Shell';

/** Past this many names a row's preview stops and counts the rest. */
const PREVIEW = 3;

/** The group open beside the list: one that exists, or one being made. */
type Open = { id: string | null; unitIds: string[] };

export function UnitGroupsPage() {
  const mayWrite = can(useMe(), 'settings.write');
  const { data: units, error: unitsError } = useLoad<Units>('/vehicles');
  const { groups, error: failed, create, update, remove } = useUnitGroups();
  const { send, busy, error } = useSend();
  // Ticks land here first: each write reloads the list, and a tick read off the list before that
  // reload arrives would undo the one before it.
  const [open, setOpen] = useState<Open | null>(null);
  const fleet = units?.vehicles;
  const nameOf = (id: string) => fleet?.find((u) => u.id === id)?.name ?? '';
  const group = groups?.find((one) => one.id === open?.id) ?? null;
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const shown = groups?.filter((one) => !q || one.name.toLowerCase().includes(q));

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
      header: m.objects_panel_members(),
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

  const unitColumns: Column<Unit>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (unit) => (
        <span className="flex items-center gap-2">
          <UnitVehicle id={unit.id} size={16} />
          <span className="font-medium">{unit.name}</span>
        </span>
      ),
    },
    { key: 'plate', header: m.common_term_plate(), cell: (unit) => unit.plate },
    {
      key: 'ident',
      header: m.common_term_device_id(),
      cell: (unit) => <span className="font-mono text-muted-foreground">{unit.ident}</span>,
    },
  ];

  const members = (unitIds: string[]) => {
    if (!open) return;
    const before = open.unitIds;
    setOpen({ ...open, unitIds });
    if (!open.id) return;
    void send(() => update(open.id as string, { unitIds })).then((kept) => {
      if (!kept)
        setOpen((now) =>
          now?.id === open.id && now.unitIds === unitIds ? { ...now, unitIds: before } : now,
        );
    });
  };

  return (
    <>
      <Problem error={error ?? failed ?? unitsError} />
      <SplitView
        editor
        aside={
          open && (group || !open.id) ? (
            <GroupPanel
              key={open.id ?? 'new'}
              name={group?.name ?? ''}
              count={open.unitIds.length}
              icon={VehicleFront}
              countLabel={m.common_term_units()}
              placeholder={m.objects_button_new_group()}
              mayWrite={mayWrite}
              busy={busy}
              onClose={() => setOpen(null)}
              onRename={(name) => void send(() => update(open.id as string, { name }))}
              onDelete={async () => {
                if (await send(() => remove(open.id as string))) setOpen(null);
              }}
              {...(open.id
                ? {}
                : {
                    onCreate: async (name: string) => {
                      const made = await send(() => create({ name, unitIds: open.unitIds }));
                      if (made) setOpen({ id: made.id, unitIds: made.unitIds });
                    },
                  })}
            />
          ) : null
        }
      >
        {open ? (
          <Members
            rows={fleet}
            columns={unitColumns}
            text={(u) => `${u.name} ${u.plate} ${u.ident}`}
            members={open.unitIds}
            onMembers={members}
            mayWrite={mayWrite}
            placeholder={m.objects_field_search_units()}
            emptyIcon={<VehicleFront />}
            emptyTitle={m.common_empty_no_units()}
            error={unitsError}
          />
        ) : (
          <div className="grid gap-3">
            <FindBar
              placeholder={m.objects_field_search_groups()}
              chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
              picks={[]}
              onText={(text) => set('q', text)}
              {...(mayWrite
                ? {
                    create: {
                      label: m.objects_button_new_group(),
                      onSelect: () => setOpen({ id: null, unitIds: [] }),
                    },
                  }
                : {})}
            />
            <Card className="overflow-hidden p-0">
              <DataTable
                dense
                rows={shown}
                loading={!groups && !failed}
                columns={columns}
                onRowClick={(one) => setOpen({ id: one.id, unitIds: one.unitIds })}
                empty={
                  <EmptyState
                    icon={<Boxes />}
                    title={q ? m.common_empty_nothing_matches() : m.objects_empty_no_unit_groups()}
                  />
                }
              />
            </Card>
          </div>
        )}
      </SplitView>
    </>
  );
}
