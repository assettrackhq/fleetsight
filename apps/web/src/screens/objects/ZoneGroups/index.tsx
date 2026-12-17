// Objects → Zones → Zone groups: named sets of zones, kept as unit groups are. The list opens a group
// beside it, and the zones take the list's place, each ticked when it is a member.

import { useState } from 'react';
import { can } from '@/access';
import { useLoad, useSend, type Zone, type ZoneGroup, type Zones } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Layers, MapPin } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { useZoneGroups } from '@/domain/zoneGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { GroupPanel, Members } from '../groups';
import { useMe } from '../Shell';
import { kindName, ZoneName } from '../Zones/look';

/** Past this many names a row's preview stops and counts the rest. */
const PREVIEW = 3;

type Open = { id: string | null; zoneIds: string[] };

export function ZoneGroupsPage() {
  const mayWrite = can(useMe(), 'zones.write');
  const { data, error: zonesError } = useLoad<Zones>('/zones');
  const { groups, error: failed, create, update, remove } = useZoneGroups();
  const { send, busy, error } = useSend();
  const [open, setOpen] = useState<Open | null>(null);
  const zones = data?.zones;
  const nameOf = (id: string) => zones?.find((z) => z.id === id)?.name ?? '';
  const group = groups?.find((one) => one.id === open?.id) ?? null;
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const shown = groups?.filter((one) => !q || one.name.toLowerCase().includes(q));

  const columns: Column<ZoneGroup>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (one) => <span className="font-medium">{one.name}</span>,
    },
    {
      key: 'count',
      header: m.common_term_zones(),
      align: 'right',
      cell: (one) => <span className="tabular-nums">{one.zoneIds.length}</span>,
    },
    {
      key: 'members',
      header: m.objects_panel_members(),
      hide: 'md',
      cell: (one) => {
        const names = one.zoneIds.slice(0, PREVIEW).map(nameOf).filter(Boolean);
        const more = one.zoneIds.length - names.length;
        return (
          <span className="text-muted-foreground">
            {[...names, ...(more > 0 ? [m.common_text_more({ count: more })] : [])].join(', ') ||
              '—'}
          </span>
        );
      },
    },
  ];

  const zoneColumns: Column<Zone>[] = [
    { key: 'name', header: m.common_term_name(), cell: (z) => <ZoneName zone={z} /> },
    { key: 'kind', header: m.common_term_type(), cell: (z) => kindName(z.shape.kind) },
  ];

  const members = (zoneIds: string[]) => {
    if (!open) return;
    const before = open.zoneIds;
    setOpen({ ...open, zoneIds });
    if (!open.id) return;
    void send(() => update(open.id as string, { zoneIds })).then((kept) => {
      if (!kept)
        setOpen((now) =>
          now?.id === open.id && now.zoneIds === zoneIds ? { ...now, zoneIds: before } : now,
        );
    });
  };

  return (
    <>
      <Problem error={error ?? failed ?? zonesError} />
      <SplitView
        editor
        aside={
          open && (group || !open.id) ? (
            <GroupPanel
              key={open.id ?? 'new'}
              name={group?.name ?? ''}
              count={open.zoneIds.length}
              icon={MapPin}
              countLabel={m.common_term_zones()}
              placeholder={m.objects_button_new_group()}
              dropBody={m.objects_dialog_delete_zone_group_body()}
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
                      const made = await send(() => create({ name, zoneIds: open.zoneIds }));
                      if (made) setOpen({ id: made.id, zoneIds: made.zoneIds });
                    },
                  })}
            />
          ) : null
        }
      >
        {open ? (
          <Members
            rows={zones}
            columns={zoneColumns}
            text={(z) => z.name}
            members={open.zoneIds}
            onMembers={members}
            mayWrite={mayWrite}
            placeholder={m.objects_field_search_zones()}
            emptyIcon={<MapPin />}
            emptyTitle={m.objects_empty_no_zones()}
            error={zonesError}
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
                      onSelect: () => setOpen({ id: null, zoneIds: [] }),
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
                onRowClick={(one) => setOpen({ id: one.id, zoneIds: one.zoneIds })}
                empty={
                  <EmptyState
                    icon={<Layers />}
                    title={q ? m.common_empty_nothing_matches() : m.objects_empty_no_zone_groups()}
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
