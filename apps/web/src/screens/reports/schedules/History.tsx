import { useState } from 'react';
import type { ReportScheduleRun, ReportScheduleRunAnswer } from '@/api';
import { api } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import {
  personText,
  recipientError,
  recipientOutcomeText,
  runStateText,
  runStateTone,
  wallClock,
} from './labels';

export function ReportScheduleHistory({
  runs,
  reportId,
  onRetry,
}: {
  runs: readonly ReportScheduleRun[];
  reportId: string;
  onRetry: () => void;
}) {
  if (!runs.length)
    return (
      <EmptyState title={m.report_schedule_title_history()} text={m.report_schedule_empty_runs()} />
    );
  return (
    <div className="grid gap-3">
      <p className="text-label text-muted-foreground">{m.report_schedule_tip_sent_not_read()}</p>
      {runs.map((run) => (
        <Run key={run.id} initial={run} reportId={reportId} onRetry={onRetry} />
      ))}
    </div>
  );
}

function Run({
  initial,
  reportId,
  onRetry,
}: {
  initial: ReportScheduleRun;
  reportId: string;
  onRetry: () => void;
}) {
  const [run, setRun] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryable =
    ['failed', 'partial'].includes(run.status) &&
    run.recipients.some((one) => one.status === 'failed');
  async function retry() {
    setBusy(true);
    setError(null);
    try {
      const answer = await api.post<ReportScheduleRunAnswer>(
        `/reports/saved/${reportId}/schedule/runs/${run.id}/retry`,
        {},
      );
      setRun(answer.run);
      onRetry();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : m.common_button_try_again());
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="grid gap-2 rounded-md border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-body font-medium">{run.subject}</h4>
        <Badge tone={runStateTone(run.status)}>
          {run.status === 'sent' && !run.recipients.length
            ? m.report_schedule_badge_no_mail()
            : runStateText(run.status)}
        </Badge>
      </div>
      <p className="text-label text-muted-foreground">
        {m.report_schedule_table_scheduled_for()}: {wallClock(run.wall, run.zone)}
      </p>
      <p className="text-label text-muted-foreground">
        {m.report_schedule_table_delivery_attempts()}: {run.tries}
      </p>
      {run.error ? (
        <p className="text-label text-danger">
          {m.common_error_save()}: {run.error}
        </p>
      ) : null}
      {run.dst !== 'normal' ? (
        <p className="text-label text-muted-foreground">
          {m.report_schedule_text_dst({ kind: run.dst })}
        </p>
      ) : null}
      <div className="grid gap-2">
        {run.recipients.map((one) => (
          <div key={one.userId} className="flex items-start justify-between gap-2">
            <div>
              <p className="text-body">
                {personText({ id: one.userId, name: one.name, email: one.email })}
              </p>
              {recipientError(one) ? (
                <p className="text-label text-muted-foreground">{recipientError(one)}</p>
              ) : null}
            </div>
            <Badge
              tone={
                one.status === 'sent' ? 'success' : one.status === 'failed' ? 'danger' : 'neutral'
              }
            >
              {recipientOutcomeText(one)}
            </Badge>
          </div>
        ))}
        {!run.recipients.length ? (
          <p className="text-label text-muted-foreground">
            {m.report_schedule_text_no_recipients()}
          </p>
        ) : null}
      </div>
      {retryable ? (
        <div>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void retry()}
            aria-label={m.report_schedule_button_retry_run({ id: run.id })}
          >
            {m.report_schedule_button_retry_failed_addresses()}
          </Button>
        </div>
      ) : null}
      <Problem error={error} />
    </article>
  );
}
