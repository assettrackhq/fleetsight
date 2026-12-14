// Settings → Zones: the places the fleet names. The list opens a zone into the editor, the map in
// the list's place and its settings beside it; an existing zone is saved whole on every change,
// a new one on Add. Zones can also come in from a KML or KMZ file.

import { useEffect, useState } from 'react';
import { can } from '@/access';
import { api, useLoad, useSend, type Zone, type ZoneBody, type Zones } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { ZoneMap } from '@/components/domain/maps';
import { PAINT } from '@/components/domain/vehicle-paint';
import { MapPin } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { emptyDraft, toDraft, toShape } from '@/domain/geofence';
import { useUnitGroups } from '@/domain/unitGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { ImportZones } from './import';
import { type Edit, ZonePanel } from './panel';

const blank = (): Edit => ({
  id: null,
  name: '',
  colour: PAINT.blue,
  description: '',
  groups: [],
  draft: emptyDraft('circle'),
});

const editOf = (zone: Zone): Edit => ({
  id: zone.id,
  name: zone.name,
  colour: zone.colour,
  description: zone.description ?? '',
  groups: zone.groups,
  draft: toDraft(zone.shape),
});

/** The body a save sends, or null while the zone has no name or no shape yet. */
export function bodyOf(edit: Edit): ZoneBody | null {
  const shape = toShape(edit.draft);
  const name = edit.name.trim();
  if (!shape || !name) return null;
  const description = edit.description.trim() || null;
  return { name, shape, colour: edit.colour, description, groups: edit.groups };
}

export function ZonesSettings() {
  const mayWrite = can(useMe(), 'zones.write');
  const { data, error: failed, reload } = useLoad<Zones>('/zones');
  const { groups } = useUnitGroups();
  const { send, busy, error } = useSend();
  const [edit, setEdit] = useState<Edit | null>(null);
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const zones = data?.zones ?? null;
  // A link from elsewhere, such as a unit's page, names the zone to open.
  const asked = params.get('zone');
  useEffect(() => {
    if (!asked || !zones) return;
    const found = zones.find((z) => z.id === asked);
    if (found) setEdit(editOf(found));
    set('zone', null);
  }, [asked, zones, set]);
  const shown = zones?.filter((z) => !q || z.name.toLowerCase().includes(q));
  const groupNames = (ids: string[]) =>
    ids.length === 0
      ? m.common_select_all()
      : (groups ?? [])
          .filter((g) => ids.includes(g.id))
          .map((g) => g.name)
          .join(', ');

  const change = (patch: Partial<Edit>) => {
    if (!edit) return;
    const next = { ...edit, ...patch };
    setEdit(next);
    const body = next.id && mayWrite ? bodyOf(next) : null;
    // Picking a ring or starting an empty one changes the draft, not the zone.
    if (next.id && body && JSON.stringify(body) !== JSON.stringify(bodyOf(edit)))
      void send(() => api.put<Zone>(`/zones/${next.id}`, body)).then(() => reload());
  };

  const add = async () => {
    const body = edit && bodyOf(edit);
    if (!body) return;
    const made = await send(() => api.post<Zone>('/zones', body));
    reload();
    if (made) setEdit(editOf(made));
  };

  const columns: Column<Zone>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (z) => (
        <span className="flex items-center gap-2 font-medium">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: z.colour }} />
          {z.name}
        </span>
      ),
    },
    {
      key: 'kind',
      header: m.common_term_type(),
      cell: (z) =>
        z.shape.kind === 'circle' ? m.settings_term_circle() : m.settings_term_polygon(),
    },
    {
      key: 'groups',
      header: m.settings_field_unit_groups(),
      hide: 'md',
      cell: (z) => <span className="text-muted-foreground">{groupNames(z.groups)}</span>,
    },
    {
      key: 'inside',
      header: m.settings_table_inside_now(),
      align: 'right',
      cell: (z) => <span className="tabular-nums">{z.unitsInside}</span>,
    },
  ];

  return (
    <>
      <Problem error={error ?? failed} />
      <SplitView
        editor
        aside={
          edit ? (
            <ZonePanel
              key={edit.id ?? 'new'}
              edit={edit}
              unitsInside={zones?.find((z) => z.id === edit.id)?.unitsInside ?? null}
              groups={groups ?? []}
              mayWrite={mayWrite}
              busy={busy}
              ready={bodyOf(edit) !== null}
              onChange={change}
              onClose={() => setEdit(null)}
              onAdd={edit.id ? undefined : add}
              onDelete={async () => {
                await send(() => api.del(`/zones/${edit.id}`));
                reload();
                setEdit(null);
              }}
            />
          ) : null
        }
      >
        {edit ? (
          <Card className="h-[calc(100vh-5.5rem)] overflow-hidden p-0">
            <ZoneMap
              key={edit.id ?? 'new'}
              draft={edit.draft}
              colour={edit.colour}
              zones={(zones ?? []).filter((z) => z.id !== edit.id)}
              onChange={mayWrite ? (draft) => change({ draft }) : undefined}
            />
          </Card>
        ) : (
          <div className="grid gap-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <FindBar
                  placeholder={m.settings_field_search_zones()}
                  chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
                  picks={[]}
                  onText={(text) => set('q', text)}
                  {...(mayWrite
                    ? {
                        create: {
                          label: m.settings_button_new_zone(),
                          onSelect: () => setEdit(blank()),
                        },
                      }
                    : {})}
                />
              </div>
              {mayWrite ? <ImportZones onDone={reload} /> : null}
            </div>
            <Card className="overflow-hidden p-0">
              <DataTable
                dense
                rows={shown}
                loading={!zones}
                columns={columns}
                onRowClick={(z) => setEdit(editOf(z))}
                empty={
                  <EmptyState
                    icon={<MapPin />}
                    title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_zones()}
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
