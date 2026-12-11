import { useEffect } from 'react';
import { type SdRequest, type SdRequests, type Unit, useLoad } from '@/api';
import { byColumn, stateColumn } from '@/components/domain/columns';
import { PART_HEAD } from '@/components/domain/modules/parts.js';
import { Badge } from '@/components/ui/badge';
import { type Column, DataTable } from '@/components/ui/table';
import { channelName } from '@/domain/channels';
import { REQUEST_META } from '@/domain/meta';
import { clock, clockExact } from '@/format';
import { m } from '@/paraglide/messages.js';

/** This unit's latest pulls off the card, newest first, with how each one stands. */
export function RecentRequests({ unit, asked }: { unit: Unit; asked: number }) {
  const { data, reload } = useLoad<SdRequests>('/sd/requests', 5_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new request is the reload trigger
  useEffect(() => {
    if (asked) reload();
  }, [asked]);
  const mine = (data?.requests ?? [])
    .filter((r) => r.vehicleId === unit.id)
    .sort((a, b) => b.askedAt.localeCompare(a.askedAt))
    .slice(0, 10);
  if (data && mine.length === 0) return null;
  const columns: Column<SdRequest>[] = [
    {
      key: 'time',
      header: m.common_term_time(),
      fixed: true,
      cell: (r) => <span className="tabular-nums">{clock(r.askedAt)}</span>,
    },
    {
      key: 'footage',
      header: m.common_term_footage(),
      className: 'tabular-nums font-medium',
      cell: (r) => `${clockExact(r.from)} – ${clockExact(r.to)}`,
    },
    {
      key: 'channels',
      header: m.common_term_channels(),
      className: 'max-w-40 truncate text-muted-foreground',
      cell: (r) => r.channels.map((n) => channelName(unit, n)).join(', '),
    },
    {
      key: 'quality',
      header: m.unit_table_quality(),
      cell: (r) => (r.quality === 'hd' ? m.common_term_hd() : m.common_term_sd()),
    },
    stateColumn((r) => (
      <Badge tone={REQUEST_META[r.status].tone}>{REQUEST_META[r.status].label}</Badge>
    )),
    byColumn((r) => r.askedBy),
  ];
  return (
    <section className="-mx-3">
      <h3 className={PART_HEAD}>{m.common_term_requests()}</h3>
      <DataTable dense rows={mine} loading={!data} rowsPerSkeleton={3} columns={columns} />
    </section>
  );
}
