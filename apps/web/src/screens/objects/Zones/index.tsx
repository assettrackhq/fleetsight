// Objects → Zones: the places the fleet names. The list opens a zone into the editor, the map in
// the list's place and its settings beside it; nothing is kept until Save, which sends the whole
// zone, and Cancel leaves it as it was. Zones can also come in from a KML or KMZ file.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useZoneGroups } from '@/domain/zoneGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { ImportZones } from './import';
import { kindName, ZoneName } from './look';
import { type Edit, ZonePanel } from './panel';

const blank = (): Edit => ({
  id: null,
  name: '',
  colour: PAINT.blue,
  description: '',
  unitGroups: [],
  zoneGroups: [],
  draft: emptyDraft('circle'),
});

const editOf = (zone: Zone): Edit => ({
  id: zone.id,
  name: zone.name,
  colour: zone.colour,
  description: zone.description ?? '',
  unitGroups: zone.unitGroups,
  zoneGroups: zone.zoneGroups,
  draft: toDraft(zone.shape),
});

/** The body Save sends, or null while the zone has no name or no shape yet. */
export function bodyOf(edit: Edit): ZoneBody | null {
  const shape = toShape(edit.draft);
  const name = edit.name.trim();
  if (!shape || !name) return null;
  const description = edit.description.trim() || null;
  const { colour, unitGroups, zoneGroups } = edit;
  return { name, shape, colour, description, unitGroups, zoneGroups };
}

/** What a change is measured by: everything but which ring is picked. */
const stamp = (edit: Edit) => JSON.stringify({ ...edit, draft: { ...edit.draft, at: null } });

const namesOf = (ids: string[], all: { id: string; name: string }[] | null) =>
  (all ?? [])
    .filter((g) => ids.includes(g.id))
    .map((g) => g.name)
    .join(', ');

export function ZonesPage() {
  const mayWrite = can(useMe(), 'zones.write');
  const { data, error: failed, reload } = useLoad<Zones>('/zones');
  const { groups: unitGroups, error: unitGroupsFailed } = useUnitGroups();
  const { groups: zoneGroups, reload: reloadGroups, error: zoneGroupsFailed } = useZoneGroups();
  const { send, busy, error } = useSend();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [opened, setOpened] = useState<Edit | null>(null);
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();
  const zones = data?.zones ?? null;
  const opening = useRef(0);
  const open = useCallback((next: Edit | null) => {
    opening.current += 1;
    setEdit(next);
    setOpened(next);
  }, []);
  // A link from elsewhere, such as a unit's page, names the zone to open.
  const asked = params.get('zone');
  useEffect(() => {
    if (!asked || !zones) return;
    const found = zones.find((z) => z.id === asked);
    if (found) open(editOf(found));
    set('zone', null);
  }, [asked, zones, set, open]);
  const editing = edit?.id;
  const others = useMemo(() => (zones ?? []).filter((z) => z.id !== editing), [zones, editing]);
  const shown = zones?.filter((z) => !q || z.name.toLowerCase().includes(q));

  const save = async () => {
    const body = edit && bodyOf(edit);
    if (!body) return;
    const at = opening.current;
    const kept = await send(() =>
      edit.id ? api.put<Zone>(`/zones/${edit.id}`, body) : api.post<Zone>('/zones', body),
    );
    reload();
    reloadGroups();
    if (!kept || at !== opening.current) return;
    const saved = editOf(kept);
    setEdit((now) => (now === edit || !now ? saved : { ...now, id: saved.id }));
    setOpened(saved);
  };

  const columns: Column<Zone>[] = [
    { key: 'name', header: m.common_term_name(), cell: (z) => <ZoneName zone={z} /> },
    { key: 'kind', header: m.common_term_type(), cell: (z) => kindName(z.shape.kind) },
    {
      key: 'groups',
      header: m.objects_tab_zone_groups(),
      hide: 'md',
      cell: (z) => (
        <span className="text-muted-foreground">{namesOf(z.zoneGroups, zoneGroups)}</span>
      ),
    },
    {
      key: 'applies',
      header: m.objects_field_applies_to(),
      hide: 'lg',
      cell: (z) => (
        <span className="text-muted-foreground">
          {z.unitGroups.length ? namesOf(z.unitGroups, unitGroups) : m.common_select_all()}
        </span>
      ),
    },
    {
      key: 'inside',
      header: m.objects_table_inside_now(),
      align: 'right',
      cell: (z) => <span className="tabular-nums">{z.unitsInside}</span>,
    },
  ];

  return (
    <>
      <Problem error={error ?? failed ?? unitGroupsFailed ?? zoneGroupsFailed} />
      <SplitView
        editor
        aside={
          edit ? (
            <ZonePanel
              key={edit.id ?? 'new'}
              edit={edit}
              unitsInside={zones?.find((z) => z.id === edit.id)?.unitsInside ?? null}
              unitGroups={unitGroups ?? []}
              zoneGroups={zoneGroups ?? []}
              mayWrite={mayWrite}
              busy={busy}
              ready={bodyOf(edit) !== null}
              dirty={!opened || stamp(edit) !== stamp(opened)}
              onChange={(patch) => setEdit({ ...edit, ...patch })}
              onClose={() => open(null)}
              onSave={() => void save()}
              onDelete={async () => {
                const at = opening.current;
                if (!(await send(() => api.del(`/zones/${edit.id}`)))) return;
                reload();
                reloadGroups();
                if (at === opening.current) open(null);
              }}
            />
          ) : null
        }
      >
        {edit ? (
          <Card className="h-sheet overflow-hidden p-0">
            <ZoneMap
              key={edit.id ?? 'new'}
              draft={edit.draft}
              colour={edit.colour}
              zones={others}
              onChange={mayWrite ? (draft) => setEdit({ ...edit, draft }) : undefined}
            />
          </Card>
        ) : (
          <div className="grid gap-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <FindBar
                  placeholder={m.objects_field_search_zones()}
                  chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
                  picks={[]}
                  onText={(text) => set('q', text)}
                  {...(mayWrite
                    ? {
                        create: {
                          label: m.objects_button_new_zone(),
                          onSelect: () => open(blank()),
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
                loading={!zones && !failed}
                columns={columns}
                onRowClick={(z) => open(editOf(z))}
                empty={
                  <EmptyState
                    icon={<MapPin />}
                    title={q ? m.common_empty_nothing_matches() : m.objects_empty_no_zones()}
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
