// The units themselves: claim a camera that is dialling in, add, change or remove a unit. A row
// opens the unit beside the list; a new one is made there too.

import { useState } from 'react';
import { can } from '@/access';
import {
  api,
  type Knocking,
  type Knocks,
  type Settings,
  type Unit,
  type UnitPatch,
  type Units,
  useLoad,
  useSend,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { GroupChips } from '@/components/domain/chips';
import { FindBar } from '@/components/domain/FindBar';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { VehicleFront } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Dot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { SD_META } from '@/domain/meta';
import { groupsOf, useUnitGroups } from '@/domain/unitGroups';
import { ago, at, dist, size } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { UnitsBulk } from './bulk';
import { Commissioning } from './commissioning';
import { ImportUnits } from './import';
import { mayAddUnits } from './locked';
import { type Draft, NewUnitPanel } from './new';
import { UnitPanel } from './panel';

const BLANK: Draft = { name: '', plate: '', ident: '', cameraChannels: 2 };

export function UnitsSettings() {
  const me = useMe();
  const { params, set } = useUrlFilters();
  const { data: units, reload } = useLoad<Units>('/vehicles', POLL_MS.steady, 'units');
  const { data: knocks, reload: reloadKnocks } = useLoad<Knocks>(
    '/cameras/knocking',
    POLL_MS.steady,
    'units',
  );
  const { send, busy, error } = useSend();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dropping, setDropping] = useState<Unit | null>(null);
  const mayWrite = can(me, 'settings.write');
  const { data: settings } = useLoad<Settings>('/settings');
  const mayAdd = mayAddUnits(mayWrite, settings);
  const locked = settings?.unitsLocked !== false;
  const { groups, update: updateGroup } = useUnitGroups();
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const q = params.get('q')?.toLowerCase();
  const group = groups?.find((g) => g.id === params.get('group'));

  const fleet = units?.vehicles ?? null;
  const found = (u: Unit) => !q || `${u.name} ${u.plate} ${u.ident}`.toLowerCase().includes(q);
  const shown = fleet?.filter((u) => found(u) && (!group || group.unitIds.includes(u.id)));
  const unit = fleet?.find((u) => u.id === open) ?? null;
  const batchIds = params.get('batch')?.split(',') ?? [];
  const batch = (fleet ?? []).filter((u) => batchIds.includes(u.id));
  const claimed = new Set((fleet ?? []).map((u) => u.ident));
  const waiting = (knocks?.cameras ?? []).filter((c) => !claimed.has(c.ident));

  async function save() {
    if (!draft) return;
    const made = await send(
      () => api.post<Unit>('/vehicles', draft),
      m.settings_receipt_unit_registered({ name: draft.name }),
    );
    setDraft(null);
    if (made) setOpen(made.id);
    reload();
    reloadKnocks();
  }

  async function drop() {
    if (!dropping) return;
    await send(
      () => api.del(`/vehicles/${dropping.id}`),
      m.settings_receipt_unit_gone({ name: dropping.name }),
    );
    setDropping(null);
    setOpen(null);
    reload();
  }

  async function update(patch: UnitPatch) {
    if (!unit) return;
    await send(() => api.patch(`/vehicles/${unit.id}`, patch));
    reload();
  }

  const start = (ident = '') => {
    setOpen(null);
    setDraft({ ...BLANK, ident });
  };

  const knockColumns: Column<Knocking & { id: string }>[] = [
    {
      key: 'ident',
      header: m.common_term_device_id(),
      cell: (camera) => (
        <span className="flex items-center gap-2">
          <Dot tone="warning" />
          <span className="font-mono">{camera.ident}</span>
        </span>
      ),
    },
    { key: 'ip', header: m.settings_table_ip_address(), cell: (camera) => camera.ip },
    {
      key: 'first',
      header: m.settings_table_first_seen(),
      hide: 'sm',
      cell: (camera) => when(camera.firstSeenAt),
    },
    { key: 'last', header: m.common_term_last_seen(), cell: (camera) => when(camera.lastSeenAt) },
    {
      key: 'act',
      header: '',
      align: 'right',
      cell: (camera) =>
        mayAdd ? (
          <Button variant="outline" size="sm" onClick={() => start(camera.ident)}>
            {m.settings_button_claim()}
          </Button>
        ) : null,
    },
  ];

  const unitColumns: Column<Unit>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (unit) => (
        <span className="flex items-center gap-2">
          <UnitVehicle unit={unit} size={28} camera />
          <span className="font-medium">{unit.name}</span>
          <span className="text-muted-foreground">{unit.plate}</span>
        </span>
      ),
    },
    {
      key: 'ident',
      header: m.common_term_device_id(),
      hide: 'md',
      cell: (unit) => <span className="font-mono text-muted-foreground">{unit.ident}</span>,
    },
    {
      key: 'groups',
      header: m.common_term_groups(),
      hide: 'md',
      cell: (unit) => <GroupChips groups={groupsOf(unit.id, groups ?? [])} />,
    },
    {
      key: 'channels',
      header: m.common_term_channels(),
      hide: 'lg',
      cell: (unit) => channelCount(unit.channels.length),
    },
    {
      key: 'odometer',
      header: m.common_term_odometer(),
      hide: 'lg',
      align: 'right',
      cell: (unit) => dist(unit.odometerKm, 0),
    },
    {
      key: 'sd',
      header: m.common_term_sd_card(),
      cell: (unit) => <MetaBadge map={SD_META} value={unit.cameraSd} />,
    },
    {
      key: 'month',
      header: m.settings_table_data_this_month(),
      hide: 'md',
      align: 'right',
      cell: (unit) => size(unit.dataMonthBytes),
    },
    {
      key: 'total',
      header: m.settings_table_data_total(),
      hide: 'md',
      align: 'right',
      cell: (unit) => size(unit.dataTotalBytes),
    },
    { key: 'seen', header: m.common_term_last_seen(), cell: (unit) => when(unit.lastSeenAt) },
  ];

  return (
    <>
      <Problem error={error} />
      {mayWrite && settings?.unitsLocked ? (
        <p className="text-body text-muted-foreground">{m.settings_text_units_locked()}</p>
      ) : null}
      <SplitView
        editor
        aside={
          draft ? (
            <NewUnitPanel
              draft={draft}
              onDraft={setDraft}
              busy={busy}
              onAdd={() => void save()}
              onClose={() => setDraft(null)}
            />
          ) : unit ? (
            <UnitPanel
              key={unit.id}
              unit={unit}
              groups={groupsOf(unit.id, groups ?? []).map((g) => g.name)}
              mayWrite={mayWrite}
              locked={locked}
              camera={settings?.camera ?? null}
              onClose={() => setOpen(null)}
              onUpdate={(patch) => void update(patch)}
              onRemove={() => setDropping(unit)}
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <FindBar
                placeholder={m.settings_field_search_units()}
                chips={[
                  ...(q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []),
                  ...(group
                    ? [{ key: 'group', label: group.name, onRemove: () => set('group', null) }]
                    : []),
                ]}
                picks={(groups ?? []).map((g) => ({
                  group: m.settings_term_group(),
                  label: g.name,
                  ...(fleet
                    ? { count: fleet.filter((u) => g.unitIds.includes(u.id) && found(u)).length }
                    : {}),
                  pick: () => set('group', g.id),
                }))}
                onText={(text) => set('q', text)}
                {...(mayAdd
                  ? { create: { label: m.settings_button_new_unit(), onSelect: () => start() } }
                  : {})}
              />
            </div>
            {mayAdd ? (
              <Button onClick={() => setImporting(true)}>{m.settings_button_import_units()}</Button>
            ) : null}
          </div>
          {batch.length > 0 ? (
            <Commissioning
              units={batch}
              onOpen={(one) => {
                setDraft(null);
                setOpen(one.id);
              }}
              onClose={() => set('batch', null)}
            />
          ) : null}
          {waiting.length > 0 ? (
            <Card className="overflow-hidden p-0">
              <CardHead title={m.settings_panel_cameras_dialling({ count: waiting.length })} />
              <DataTable
                dense
                rows={waiting.map((camera) => ({ ...camera, id: camera.ident }))}
                columns={knockColumns}
              />
            </Card>
          ) : null}
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={shown}
              loading={!fleet}
              columns={unitColumns}
              active={open}
              selected={picked}
              onSelect={setPicked}
              onRowClick={(one) => {
                setDraft(null);
                setOpen(one.id);
              }}
              empty={
                <EmptyState
                  icon={<VehicleFront />}
                  title={q || group ? m.common_empty_nothing_matches() : m.common_empty_no_units()}
                />
              }
            />
          </Card>
        </div>
      </SplitView>

      <UnitsBulk
        picked={(fleet ?? []).filter((u) => picked.has(u.id))}
        groups={groups}
        mayWrite={mayWrite}
        update={updateGroup}
        onClear={() => setPicked(new Set())}
      />
      <ImportUnits
        open={importing}
        onClose={() => setImporting(false)}
        onDone={(ids) => {
          setImporting(false);
          set('batch', ids.join(','));
          reload();
          reloadKnocks();
        }}
      />
      <Confirm
        open={dropping !== null}
        onClose={() => setDropping(null)}
        onConfirm={() => void drop()}
        title={
          dropping
            ? m.settings_dialog_remove_name({ name: dropping.name })
            : m.settings_dialog_remove_unit()
        }
        verb={m.settings_dialog_remove_confirm()}
        danger
        busy={busy}
      />
    </>
  );
}

const channelCount = (count: number) => m.common_text_channels({ count });

const when = (iso: string | null) => (
  <span className="text-muted-foreground" title={iso ? at(iso) : undefined}>
    {ago(iso)}
  </span>
);
