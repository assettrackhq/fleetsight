// The Trash list: each deleted record with its kind, who deleted it and how long it can come back.
// Restoring is offered to every role; dropping for good only to an owner.

import type { ReactNode } from 'react';
import type { TrashItem } from '@/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { type Column, DataTable } from '@/components/ui/table';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';

const KINDS: Record<string, () => string> = {
  vehicle: () => m.settings_term_trash_vehicle(),
  unit_group: () => m.settings_term_trash_unit_group(),
  media: () => m.settings_term_trash_media(),
  zone: () => m.settings_term_trash_zone(),
  zone_group: () => m.settings_term_trash_zone_group(),
  alert: () => m.settings_term_trash_alert(),
  dashboard: () => m.settings_term_trash_dashboard(),
  saved_report: () => m.settings_term_trash_saved_report(),
  layout: () => m.settings_term_trash_layout(),
  sensor: () => m.settings_term_trash_sensor(),
  sensor_template: () => m.settings_term_trash_sensor_template(),
  sensor_template_entry: () => m.settings_term_trash_sensor_template_entry(),
  driver_assignment: () => m.settings_term_trash_driver_assignment(),
  person: () => m.settings_term_trash_person(),
  invite: () => m.settings_term_trash_invite(),
};

export const kindLabel = (kind: string) => KINDS[kind]?.() ?? kind;

export function trashColumns({
  mayDrop,
  onRestore,
  onDrop,
}: {
  mayDrop: boolean;
  onRestore: (item: TrashItem) => void;
  onDrop: (item: TrashItem) => void;
}): Column<TrashItem>[] {
  return [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (item) => <span className="font-medium">{item.label}</span>,
    },
    {
      key: 'kind',
      header: m.settings_table_kind(),
      cell: (item) => kindLabel(item.kind),
    },
    {
      key: 'deletedBy',
      header: m.settings_table_deleted_by(),
      hide: 'md',
      cell: (item) => <span className="text-muted-foreground">{item.deletedByName || '—'}</span>,
    },
    {
      key: 'deleted',
      header: m.settings_table_deleted(),
      cell: (item) => (
        <span className="text-muted-foreground" title={at(item.deletedAt)}>
          {ago(item.deletedAt)}
        </span>
      ),
    },
    {
      key: 'keptUntil',
      header: m.settings_table_kept_until(),
      hide: 'sm',
      cell: (item) => <span className="text-muted-foreground">{at(item.purgeAfter)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (item) => (
        <span className="flex justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={() => onRestore(item)}>
            {m.settings_button_restore()}
          </Button>
          {mayDrop ? (
            <Button variant="ghost" size="sm" className="text-danger" onClick={() => onDrop(item)}>
              {m.settings_button_delete_forever()}
            </Button>
          ) : null}
        </span>
      ),
    },
  ];
}

export function TrashTable({
  items,
  loading,
  mayDrop,
  onRestore,
  onDrop,
  empty,
  pager,
}: {
  items: TrashItem[] | undefined;
  loading: boolean;
  mayDrop: boolean;
  onRestore: (item: TrashItem) => void;
  onDrop: (item: TrashItem) => void;
  empty: ReactNode;
  pager?: ReactNode;
}) {
  return (
    <Card className="overflow-hidden p-0">
      <DataTable
        rows={items}
        loading={loading}
        columns={trashColumns({ mayDrop, onRestore, onDrop })}
        empty={empty}
      />
      {pager}
    </Card>
  );
}
