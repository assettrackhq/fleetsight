// Connection log: the camera's sessions and the commands sent to it, as the gateway saw them, newest
// first. It reads one unit's log, so a scope of many units does not offer it.

import { type DeviceLogEntry, LoadMore, useInfinite } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { Radio } from '@/components/icons';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { at, num } from '@/format';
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

/** The log has no id of its own; its unit, moment, event and command identify an entry. */
const rowId = (e: DeviceLogEntry) =>
  [e.at, e.event, e.command, e.reason, e.rttMs, e.detail].join('|');

/** Entries alike in every field get a counter, so React keys stay unique. */
function withIds(entries: DeviceLogEntry[]): Row[] {
  const seen = new Map<string, number>();
  return entries.map((e) => {
    const key = rowId(e);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { ...e, id: n ? `${key}|${n}` : key };
  });
}

const COLUMNS: Column<Row>[] = [
  { key: 'at', header: m.common_term_time(), cell: (r) => at(r.at), className: 'tabular-nums' },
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

function LogTable({ id }: { id: string }) {
  const { items, total, error, more } = useInfinite<DeviceLogEntry>(
    `/vehicles/${id}/log?pageSize=${PAGE_SIZE.list}`,
    'entries',
    POLL_MS.steady,
  );
  if (!items && !error) return <Skeletons n={4} className={ROW_SKELETON} />;
  if (!items)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Problem error={error} />
      </div>
    );
  const rows = withIds(items);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Problem error={error} />
      <DataTable
        dense
        height="min-h-0 flex-1"
        rows={rows}
        columns={COLUMNS}
        empty={<EmptyState icon={<Radio />} title={m.unit_empty_no_log()} />}
        after={
          <LoadMore
            key={items.length}
            onMore={more}
            done={Boolean(error) || items.length >= total}
          />
        }
      />
    </div>
  );
}

/** Keyed by unit so another unit starts in its loading state instead of showing these rows. */
function Body({ scope }: BodyProps) {
  const id = scope.unit?.id;
  if (!id) return <EmptyState icon={<Radio />} title={m.unit_empty_log_needs_unit()} />;
  return <LogTable key={id} id={id} />;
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
