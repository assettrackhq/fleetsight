import type { TimeOccurrence } from '@routly/contract';
import { useEffect, useState } from 'react';
import { api, type TimeOccurrences, useLoad, useSend } from '@/api';
import { History, RotateCcwClock } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ROLE_META } from '@/domain/meta';

import { m } from '@/paraglide/messages.js';
import { SectionHead } from '../SectionHead';
import { nextDate, wallDate } from './labels';

const STATE: Record<TimeOccurrence['status'], 'success' | 'neutral' | 'danger' | 'accent'> = {
  sent: 'success',
  partial: 'neutral',
  failed: 'danger',
  missed: 'danger',
  pending: 'accent',
  cancelled: 'neutral',
};
const label = (state: TimeOccurrence['status']) =>
  ({
    sent: m.timealerts_badge_sent(),
    partial: m.timealerts_badge_partial(),
    failed: m.timealerts_badge_failed(),
    missed: m.timealerts_badge_missed(),
    pending: m.timealerts_badge_pending(),
    cancelled: m.timealerts_badge_cancelled(),
  })[state];

const recipientLabel = (state: TimeOccurrence['recipients'][number]['status']) =>
  state === 'skipped' ? m.timealerts_badge_skipped() : label(state);

function Occurrence({
  row,
  mayWrite,
  onRetry,
  busy,
}: {
  row: TimeOccurrence;
  mayWrite: boolean;
  onRetry: (row: TimeOccurrence) => void;
  busy: boolean;
}) {
  return (
    <article className="grid min-w-0 gap-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-body font-medium">{row.alertName}</h3>
        <Badge tone={STATE[row.status]}>{label(row.status)}</Badge>
      </div>
      <dl className="grid min-w-0 gap-1 text-body">
        <div>
          <dt className="inline text-muted-foreground">{m.timealerts_table_wall()}: </dt>
          <dd className="inline">
            {wallDate(row.wall)} · {row.zone}
          </dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{m.timealerts_term_instant()}: </dt>
          <dd className="inline">
            {row.scheduledAt ? nextDate(row.scheduledAt, row.zone) : m.timealerts_history_gap()}
          </dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{m.timealerts_field_subject()}: </dt>
          <dd className="inline break-words">{row.subject}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{m.timealerts_field_body()}: </dt>
          <dd className="whitespace-pre-wrap break-words">{row.body}</dd>
        </div>
      </dl>
      <ul className="grid gap-1 text-label">
        {row.recipients.map((one) => (
          <li key={one.userId} className="break-words">
            <Badge
              tone={
                one.status === 'sent' ? 'success' : one.status === 'failed' ? 'danger' : 'neutral'
              }
            >
              {one.name}
              {one.role ? ` (${ROLE_META[one.role].label})` : ''}: {recipientLabel(one.status)}
            </Badge>
            {one.error ? <span className="ml-1 text-muted-foreground">— {one.error}</span> : null}
          </li>
        ))}
      </ul>
      <p className="text-body whitespace-pre-wrap break-words">{row.result}</p>
      <div className="flex flex-wrap items-center gap-2 text-label text-muted-foreground">
        <span>{m.timealerts_text_attempts({ count: row.tries })}</span>
        {mayWrite && ['missed', 'failed', 'partial'].includes(row.status) ? (
          <Button size="sm" icon={<RotateCcwClock />} disabled={busy} onClick={() => onRetry(row)}>
            {m.timealerts_button_retry()}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

export function TimeAlertHistory({
  alertId,
  mayWrite,
}: {
  alertId: string | null;
  mayWrite: boolean;
}) {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<TimeOccurrence[]>([]);
  const [total, setTotal] = useState(0);
  const path = `${alertId ? `/time-alerts/${alertId}/occurrences` : '/time-alerts/history'}?page=${page}`;
  const { data, error, loading, reload } = useLoad<TimeOccurrences>(path);
  const { send, busy, error: failed } = useSend();
  useEffect(() => {
    if (!data || data.page !== page) return;
    setTotal(data.total);
    setRows((old) => {
      if (page === 1) return data.occurrences;
      const seen = new Set(old.map((one) => one.id));
      return [...old, ...data.occurrences.filter((one) => !seen.has(one.id))];
    });
  }, [data, page]);
  const retry = async (row: TimeOccurrence) => {
    const done = await send(() =>
      api.post<TimeOccurrence>(`/time-alerts/${row.alertId}/occurrences/${row.id}/retry`, {}),
    );
    if (done) setRows((old) => old.map((one) => (one.id === done.id ? done : one)));
  };
  return (
    <FlatHost value>
      <SectionHead />
      {failed ? <Problem error={failed} /> : null}
      <Problem error={error} />
      <div className="panel-surface elevation-flat grid min-w-0 divide-y divide-border/60 overflow-hidden rounded-lg">
        {rows.length ? (
          rows.map((row) => (
            <Occurrence key={row.id} row={row} mayWrite={mayWrite} onRetry={retry} busy={busy} />
          ))
        ) : loading || error ? null : (
          <EmptyState icon={<History />} title={m.timealerts_empty_history()} />
        )}
      </div>
      {rows.length < total || (error !== null && rows.length > 0) ? (
        <Button
          onClick={() => (error ? reload() : setPage((old) => old + 1))}
          disabled={error === null && data !== null && data.page !== page}
          className="w-full"
        >
          {m.timealerts_button_load_more()}
        </Button>
      ) : null}
    </FlatHost>
  );
}
