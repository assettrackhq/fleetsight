// The units an import named, while they are being fitted: each row turns ready once its camera has
// shown everything an installer checks before leaving the vehicle.

import type { Unit } from '@/api';
import { Badge } from '@/components/ui/badge';
import { CloseButton } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { type Column, DataTable } from '@/components/ui/table';
import { SD_META } from '@/domain/meta';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';

export const isReady = (u: Unit) =>
  u.connected &&
  u.fix &&
  (u.cameraChannels === null ||
    (u.cameraSd === 'ok' && !u.cameraObstructed && !!u.cameraLastClipAt));

export function Commissioning({
  units,
  onOpen,
  onClose,
}: {
  units: Unit[];
  onOpen: (unit: Unit) => void;
  onClose: () => void;
}) {
  const ready = units.filter(isReady).length;
  const columns: Column<Unit>[] = [
    {
      key: 'unit',
      header: m.common_term_unit(),
      cell: (u) => (
        <span className="grid">
          <span className="font-medium">{u.name}</span>
          <span className="font-mono text-caption text-muted-foreground">{u.ident}</span>
        </span>
      ),
    },
    {
      key: 'air',
      header: m.settings_table_on_air(),
      cell: (u) => (
        <span
          className="flex items-center gap-2"
          title={u.lastSeenAt ? at(u.lastSeenAt) : undefined}
        >
          <Badge tone={u.connected ? 'success' : 'neutral'}>
            {u.connected ? m.settings_badge_on_air() : m.settings_badge_waiting()}
          </Badge>
          {u.lastSeenAt ? <span className="text-muted-foreground">{ago(u.lastSeenAt)}</span> : null}
        </span>
      ),
    },
    {
      key: 'gps',
      header: m.settings_table_gps(),
      cell: (u) =>
        u.fix ? (
          <Badge tone="success">
            {m.settings_badge_fix({ count: u.position.satellites ?? 0 })}
          </Badge>
        ) : (
          <Badge tone={u.lastSeenAt ? 'warning' : 'neutral'}>{m.settings_badge_no_fix()}</Badge>
        ),
    },
    {
      key: 'sd',
      header: m.common_term_sd(),
      cell: (u) =>
        u.cameraChannels === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <Badge tone={SD_META[u.cameraSd].tone}>{SD_META[u.cameraSd].label}</Badge>
        ),
    },
    {
      key: 'lens',
      header: m.settings_table_lens(),
      cell: (u) =>
        u.cameraChannels === null ? (
          <span className="text-muted-foreground">—</span>
        ) : u.cameraObstructed ? (
          <Badge tone="danger">{m.settings_badge_lens_covered()}</Badge>
        ) : u.cameraHealthAt ? (
          <Badge tone="success">{m.settings_badge_lens_clear()}</Badge>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: 'clip',
      header: m.settings_table_first_clip(),
      cell: (u) =>
        u.cameraChannels === null ? (
          <span className="text-muted-foreground">—</span>
        ) : u.cameraLastClipAt ? (
          <span className="text-muted-foreground" title={at(u.cameraLastClipAt)}>
            {ago(u.cameraLastClipAt)}
          </span>
        ) : (
          <Badge>{m.settings_badge_no_clip()}</Badge>
        ),
    },
    {
      key: 'ready',
      header: '',
      align: 'right',
      cell: (u) => (isReady(u) ? <Badge tone="success">{m.common_badge_ready()}</Badge> : null),
    },
  ];

  return (
    <Card className="overflow-hidden p-0">
      <CardHead
        title={m.settings_panel_commissioning({ ready, total: units.length })}
        hint={
          <span title={m.settings_tip_commissioning()}>
            {m.settings_text_commissioning_refresh()}
          </span>
        }
        action={<CloseButton onClose={onClose} />}
      />
      <DataTable
        dense
        rows={units}
        columns={columns}
        onRowClick={onOpen}
        rowClassName={(u) => isReady(u) && 'bg-success/10'}
      />
    </Card>
  );
}
