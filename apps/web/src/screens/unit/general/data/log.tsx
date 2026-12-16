// Connection log: the camera's sessions and the commands sent to it, as the gateway saw them, newest
// first. It reads one unit's log, so a scope of many units does not offer it.

import { type DeviceLogEntry, LoadMore, useInfinite } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { Radio } from '@/components/icons';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { type Column, DataTable } from '@/components/ui/table';
import { dayAt, num } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { BodyProps, Source } from './model';

const EVENT: Record<DeviceLogEntry['event'], () => string> = {
  'session.opened': m.unit_text_log_connected,
  'session.closed': m.unit_text_log_disconnected,
  'command.sent': m.unit_text_log_command_sent,
  'command.answered': m.unit_text_log_command_answered,
  'command.failed': m.unit_text_log_command_failed,
  'recompute.failed': m.unit_text_log_recompute_failed,
};

const REASON: Record<NonNullable<DeviceLogEntry['reason']>, () => string> = {
  by_device: m.unit_text_log_by_device,
  idle_timeout: m.unit_text_log_idle_timeout,
  gateway_restart: m.unit_text_log_gateway_restart,
  replaced: m.unit_text_log_replaced,
  error: m.unit_text_log_error,
  not_connected: m.unit_text_log_not_connected,
  no_answer: m.unit_text_log_no_answer,
  refused: m.unit_text_log_refused,
};

type Row = DeviceLogEntry & { id: string };

const COLUMNS: Column<Row>[] = [
  { key: 'at', header: m.common_term_time(), cell: (r) => dayAt(r.at), className: 'tabular-nums' },
  { key: 'event', header: m.common_term_event(), cell: (r) => EVENT[r.event]() },
  {
    key: 'reason',
    header: m.unit_table_reason(),
    cell: (r) => (r.reason ? REASON[r.reason]() : ''),
  },
  {
    key: 'detail',
    header: m.common_term_details(),
    className: 'max-w-60 truncate tabular-nums',
    cell: (r) =>
      [
        r.command,
        r.rttMs === null ? null : m.unit_text_log_round_trip({ ms: num(r.rttMs) }),
        r.detail,
      ]
        .filter(Boolean)
        .join(' · '),
  },
];

function Body({ scope }: BodyProps) {
  const id = scope.unit?.id;
  const { items, total, more } = useInfinite<DeviceLogEntry>(
    id ? `/vehicles/${id}/log?pageSize=${PAGE_SIZE.list}` : null,
    'entries',
  );
  if (!items) return <Skeletons n={4} className={ROW_SKELETON} />;
  const rows = items.map((e, i) => ({ ...e, id: String(i) }));
  return (
    <DataTable
      dense
      height="h-full"
      rows={rows}
      columns={COLUMNS}
      empty={<EmptyState icon={<Radio />} title={m.unit_empty_no_log()} />}
      after={<LoadMore key={items.length} onMore={more} done={items.length >= total} />}
    />
  );
}

export const LOG: Source = {
  key: 'log',
  label: m.unit_title_connection_log(),
  icon: Radio,
  shows: ['table'],
  many: [],
  defaults: { show: 'table', fields: [], only: {} },
  size: { w: 6, h: 4 },
  flush: () => true,
  useFields: () => [],
  Body,
};
