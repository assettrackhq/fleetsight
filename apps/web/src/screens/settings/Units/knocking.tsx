// Cameras dialling in that no unit claims yet.

import type { Knocking } from '@/api';
import { Dot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { type Column, DataTable } from '@/components/ui/table';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';

export const Seen = ({ iso }: { iso: string | null }) => (
  <span className="text-muted-foreground" title={iso ? at(iso) : undefined}>
    {ago(iso)}
  </span>
);

export function KnockingCard({
  cameras,
  onClaim,
}: {
  cameras: Knocking[];
  /** Absent for someone who may not add units. */
  onClaim: ((ident: string) => void) | undefined;
}) {
  if (cameras.length === 0) return null;
  const columns: Column<Knocking & { id: string }>[] = [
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
      cell: (camera) => <Seen iso={camera.firstSeenAt} />,
    },
    {
      key: 'last',
      header: m.common_term_last_seen(),
      cell: (camera) => <Seen iso={camera.lastSeenAt} />,
    },
    {
      key: 'act',
      header: '',
      align: 'right',
      cell: (camera) =>
        onClaim ? (
          <Button variant="outline" size="sm" onClick={() => onClaim(camera.ident)}>
            {m.settings_button_claim()}
          </Button>
        ) : null,
    },
  ];
  return (
    <Card className="overflow-hidden p-0">
      <CardHead title={m.settings_panel_cameras_dialling({ count: cameras.length })} />
      <DataTable
        dense
        rows={cameras.map((camera) => ({ ...camera, id: camera.ident }))}
        columns={columns}
      />
    </Card>
  );
}
