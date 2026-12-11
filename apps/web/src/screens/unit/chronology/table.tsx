// The chronology as rows to sort and scan: every trip, stop and task of the span, one per line.

import { useMemo } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { type Column, DataTable } from '@/components/ui/table';
import { CARD_META, eventName } from '@/domain/meta';
import { dist, span, stamp } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { Leg } from './list';
import { type Opened, writeOpen } from './open';

type Row = {
  id: string;
  item: Opened;
  kind: string;
  begin: string;
  end: string | null;
  title: string;
  place: string | null;
  km: number | null;
  status: Leg['events'][number]['reviewStatus'] | null;
};

/** Every leg and every task in it as its own row, newest first. */
export function rowsOf(legs: Leg[]): Row[] {
  return legs.flatMap((leg) => {
    const own: Row =
      leg.kind === 'trip'
        ? {
            id: writeOpen({ kind: 'trip', id: leg.trip.id }),
            item: { kind: 'trip', id: leg.trip.id },
            kind: m.common_term_trip(),
            begin: leg.trip.begin,
            end: leg.trip.end,
            title: [leg.trip.startAddress, leg.trip.endAddress].filter(Boolean).join(' → '),
            place: leg.trip.endAddress,
            km: leg.trip.distanceKm,
            status: null,
          }
        : {
            id: writeOpen({ kind: 'stop', at: leg.at }),
            item: { kind: 'stop', at: leg.at },
            kind: m.unit_term_parking(),
            begin: leg.at,
            end: leg.until,
            title: m.common_badge_parked(),
            place: leg.place,
            km: null,
            status: null,
          };
    const tasks: Row[] = [...leg.events].reverse().map((e) => ({
      id: e.id,
      item: { kind: 'task', id: e.id },
      kind: m.unit_term_task(),
      begin: e.occurredAt,
      end: null,
      title: eventName(e.type),
      place: e.address,
      km: null,
      status: e.reviewStatus,
    }));
    return [own, ...tasks];
  });
}

const lasted = (row: Row) => (row.end ? Date.parse(row.end) - Date.parse(row.begin) : null);

const COLUMNS: Column<Row>[] = [
  { key: 'kind', header: m.common_term_type(), cell: (r) => r.kind, sort: (r) => r.kind },
  {
    key: 'begin',
    header: m.common_term_start(),
    cell: (r) => stamp(r.begin),
    sort: (r) => r.begin,
  },
  {
    key: 'end',
    header: m.common_term_end(),
    cell: (r) => (r.end ? stamp(r.end) : '—'),
    hide: 'md',
  },
  {
    key: 'duration',
    header: m.common_term_duration(),
    align: 'right',
    cell: (r) => {
      const ms = lasted(r);
      return ms === null ? '—' : span(ms);
    },
    sort: lasted,
  },
  {
    key: 'distance',
    header: m.common_term_distance(),
    align: 'right',
    cell: (r) => (r.km === null ? '—' : dist(r.km)),
    sort: (r) => r.km,
  },
  {
    key: 'what',
    header: m.common_term_details(),
    cell: (r) => r.title,
    className: 'max-w-80 truncate',
  },
  { key: 'place', header: m.common_term_address(), cell: (r) => r.place ?? '—', hide: 'lg' },
  {
    key: 'status',
    header: m.common_term_status(),
    cell: (r) =>
      r.status ? <Badge tone={CARD_META[r.status].tone}>{CARD_META[r.status].label}</Badge> : null,
    sort: (r) => r.status,
  },
];

export function ChronologyTable({
  legs,
  loading,
  open,
  onOpen,
}: {
  legs: Leg[];
  loading: boolean;
  open: string | null;
  onOpen: (item: Opened) => void;
}) {
  const rows = useMemo(() => rowsOf(legs), [legs]);
  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <DataTable
        dense
        height="min-h-0 flex-1"
        rows={loading ? undefined : rows}
        loading={loading}
        columns={COLUMNS}
        sortKey="fs.chronology.sort"
        active={open}
        onRowClick={(row) => onOpen(row.item)}
        empty={<EmptyState title={m.common_empty_nothing_in_period()} />}
      />
    </Card>
  );
}
