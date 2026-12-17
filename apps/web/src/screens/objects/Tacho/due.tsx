// Tachograph → Due, and Drivers' cards: when each tracked vehicle and driver next needs a download.
// The cards tab is the same list held to drivers, with the card's expiry and the driver's copy.

import { useState } from 'react';
import { can } from '@/access';
import { api, type TachoDue, type TachoDueList, useLoad, useSend } from '@/api';
import { Gauge } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { type Column, DataTable } from '@/components/ui/table';
import { date } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { ComplianceDialog } from './compliance';
import { ExportDialog } from './export';
import { TachoFrame } from './frame';
import { DueState } from './look';
import { TrackDialog } from './track';

/// A vehicle and a driver may share an id, so a row is keyed by both.
type Line = TachoDue & { of: TachoDue };

export function DuePage({ cards = false }: { cards?: boolean }) {
  const me = useMe();
  const mayTrack = can(me, 'tacho.upload');
  const mayExport = can(me, 'tacho.export');
  const { params, set, page, setPage } = useUrlFilters();
  const subject = cards ? 'driver' : (params.get('subject') ?? '');
  const state = params.get('state') ?? '';
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (subject) query.set('subject', subject);
  if (state) query.set('state', state);
  const { data, error: failed, reload } = useLoad<TachoDueList>(`/tacho/due?${query}`);
  const { send, error } = useSend();
  const [tracking, setTracking] = useState(false);
  const [copyFor, setCopyFor] = useState<TachoDue | null>(null);
  const [reading, setReading] = useState<TachoDue | null>(null);
  const rows: Line[] | undefined = data?.due.map((d) => ({
    ...d,
    id: `${d.subject}:${d.id}`,
    of: d,
  }));

  const untrack = async (row: TachoDue) => {
    const done = await send(
      () => api.del(`/tacho/units/${encodeURIComponent(row.id)}`),
      m.tacho_receipt_untracked(),
    );
    if (done !== undefined) reload();
  };

  const columns: Column<Line>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (row) => <span className="font-medium">{row.name}</span>,
    },
    ...(cards
      ? []
      : [
          {
            key: 'subject',
            header: m.tacho_table_subject(),
            hide: 'sm' as const,
            cell: (row: Line) => (
              <span className="text-muted-foreground">
                {row.subject === 'vehicle' ? m.tacho_badge_vu() : m.tacho_badge_card()}
              </span>
            ),
          },
        ]),
    {
      key: 'covered',
      header: m.tacho_table_covered(),
      hide: 'md',
      cell: (row) =>
        row.coveredThrough ? (
          <span className="tabular-nums">{date(row.coveredThrough)}</span>
        ) : (
          <Badge tone="warning">{m.tacho_badge_no_download()}</Badge>
        ),
    },
    {
      key: 'due',
      header: <span title={m.tacho_tip_due()}>{m.tacho_table_due()}</span>,
      label: m.tacho_table_due(),
      cell: (row) => <span className="tabular-nums">{date(row.dueOn)}</span>,
    },
    {
      key: 'state',
      header: m.common_term_status(),
      cell: (row) => (
        <span className="flex flex-wrap gap-1">
          <DueState due={row} />
          {row.lockGaps.length > 0 ? <Badge tone="warning">{m.tacho_badge_locked()}</Badge> : null}
        </span>
      ),
    },
    ...(cards
      ? [
          {
            key: 'expires',
            header: m.tacho_table_card_expires(),
            cell: (row: Line) =>
              row.cardExpired ? (
                <Badge tone="danger">{m.tacho_badge_expired()}</Badge>
              ) : row.cardExpiresOn ? (
                <span className="tabular-nums">{date(row.cardExpiresOn)}</span>
              ) : null,
          },
        ]
      : []),
    {
      key: 'act',
      header: '',
      align: 'right',
      cell: (row) =>
        row.subject === 'driver' ? (
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="ghost" onClick={() => setReading(row.of)}>
              {m.tacho_button_infringements()}
            </Button>
            {mayExport ? (
              <Button size="sm" variant="ghost" onClick={() => setCopyFor(row.of)}>
                {m.tacho_button_driver_copy()}
              </Button>
            ) : null}
          </div>
        ) : row.subject === 'vehicle' && mayTrack ? (
          <Button size="sm" variant="ghost" onClick={() => void untrack(row.of)}>
            {m.tacho_button_untrack()}
          </Button>
        ) : null,
    },
  ];

  const tools = (
    <>
      {cards ? null : (
        <Select
          value={subject}
          aria-label={m.tacho_table_subject()}
          onChange={(e) => set('subject', e.currentTarget.value || null)}
          className="w-auto"
        >
          <option value="">{m.tacho_select_all_subjects()}</option>
          <option value="vehicle">{m.tacho_select_vehicles()}</option>
          <option value="driver">{m.tacho_select_drivers()}</option>
        </Select>
      )}
      <Select
        value={state}
        aria-label={m.common_term_status()}
        onChange={(e) => set('state', e.currentTarget.value || null)}
        className="w-auto"
      >
        <option value="">{m.tacho_select_all_states()}</option>
        <option value="overdue">{m.tacho_badge_overdue()}</option>
        <option value="soon">{m.tacho_badge_soon()}</option>
        <option value="ok">{m.tacho_badge_ok()}</option>
      </Select>
      {mayTrack && !cards ? (
        <Button variant="ghost" onClick={() => setTracking(true)}>
          {m.tacho_button_track()}
        </Button>
      ) : null}
    </>
  );

  return (
    <TachoFrame tools={tools} onUploaded={reload}>
      <Problem error={failed ?? error} />
      <Card className="overflow-hidden p-0">
        <DataTable
          dense
          rows={rows}
          loading={!data && !failed}
          columns={columns}
          empty={
            <EmptyState
              icon={<Gauge />}
              title={
                state || (!cards && subject)
                  ? m.common_empty_nothing_matches()
                  : cards
                    ? m.tacho_empty_cards()
                    : m.tacho_empty_due()
              }
              {...(cards || state || subject ? {} : { text: m.tacho_empty_due_note() })}
            />
          }
        />
      </Card>
      {data ? (
        <Pager page={data.page} pages={Math.ceil(data.total / data.pageSize)} onPage={setPage} />
      ) : null}
      {tracking ? (
        <TrackDialog
          onClose={() => setTracking(false)}
          onDone={() => {
            setTracking(false);
            reload();
          }}
        />
      ) : null}
      {reading ? (
        <ComplianceDialog
          driver={{ id: reading.id, name: reading.name }}
          onClose={() => setReading(null)}
        />
      ) : null}
      {copyFor ? (
        <ExportDialog
          driver={{ id: copyFor.id, name: copyFor.name }}
          onClose={() => setCopyFor(null)}
        />
      ) : null}
    </TachoFrame>
  );
}
