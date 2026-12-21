// Report: any question the report engine answers, over the card's units and the page's period, as
// a number, a line, bars, a pie or its table. A dashboard from before cards is made of these. A card
// holding `reportId` shows a kept template instead, always as its table, and follows its edits.

import { useEffect, useState } from 'react';
import { api, type RanScreen, type RanWidget } from '@/api';
import { FileSpreadsheet, Sheet } from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { RetryProblem } from '@/components/ui/notice';
import { PickRow } from '@/components/ui/setting-rows';
import type { Period } from '@/domain/period';
import { runDays, useReportTemplates } from '@/domain/reports';
import { m } from '@/paraglide/messages.js';
import { WidgetBody } from '../../../dashboards/views.tsx';
import { ChartBody } from './custom';
import { ChartRows, START, shown } from './custom-panel';
import type { BodyProps, Config, ExtraProps, Scope, Source } from './model';
import { shownFor, useRun } from './number';

function TableBody({ scope, config, period, by }: BodyProps) {
  const widget = shown(config.widget ?? START, 'table', by);
  const { ran, failed } = useRun(widget, scope, period);
  if (failed) return <RetryProblem error={failed} className="space-y-2 px-2 py-1" />;
  if (!ran) return <Skeleton className="h-full min-h-7 w-full" />;
  return <WidgetBody ran={ran} />;
}

/** What a kept template's answer is for: the template and the units, leaving the period to change in place. */
export const templateSubject = (reportId: string | undefined, scope: Scope) =>
  reportId ? JSON.stringify([reportId, scope.unitIds, scope.groupIds]) : null;

type TemplateAnswer = { subject: string; ran: RanWidget | null };

/**
 * A kept template over a scope and a period, run the way a saved screen runs it — the server reads
 * the template by id on every run — so the card, a shared link and a print draw the same table.
 */
export function useTemplateRun(reportId: string | undefined, scope: Scope, period: Period | null) {
  const { unitIds, groupIds } = scope;
  const [answer, setAnswer] = useState<TemplateAnswer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const subject = templateSubject(reportId, scope);
  const asked = reportId && period && JSON.stringify([reportId, period, unitIds, groupIds]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: asked stands for the run's inputs
  useEffect(() => {
    setFailed(null);
    if (!reportId || !period || !subject) return setAnswer(null);
    let live = true;
    const config: Config = { data: 'report', show: 'table', fields: [], only: {}, reportId };
    api
      .post<RanScreen>('/dashboards/run', {
        definition: { cards: [{ key: 'one', w: 12, h: 6, config }] },
        ...runDays(period),
        unitIds,
        ...(groupIds?.length ? { groupIds } : {}),
      })
      .then((answer) => {
        if (!live) return;
        const one = answer.widgets[0] ?? null;
        setAnswer({ subject, ran: one });
        if (one?.error) setFailed(one.error);
      })
      .catch(
        (e: unknown) =>
          live && setFailed(e instanceof Error ? e.message : m.unit_error_not_answered()),
      );
    return () => {
      live = false;
    };
  }, [asked]);

  return { ran: period ? shownFor(answer, subject) : null, failed };
}

function TemplateBody({ scope, config, period }: BodyProps) {
  const { ran, failed } = useTemplateRun(config.reportId, scope, period);
  if (failed) return <p className="text-label text-muted-foreground">{failed}</p>;
  if (!ran) return <Skeleton className="h-full min-h-7 w-full" />;
  return <WidgetBody ran={ran} />;
}

const Body = (props: BodyProps) =>
  props.config.reportId ? (
    <TemplateBody {...props} />
  ) : props.config.show === 'table' ? (
    <TableBody {...props} />
  ) : (
    <ChartBody {...props} />
  );

/** A card's template; a card that draws its own widget gets the chart rows that build it. */
function ReportRows(props: ExtraProps) {
  const own = Boolean(props.config.widget) && !props.config.reportId;
  const { templates, error, reload } = useReportTemplates(!own);
  if (own) return <ChartRows {...props} />;
  if (templates === null) {
    if (error)
      return <RetryProblem error={error} onRetry={reload} className="space-y-2 px-2 py-1" />;
    return <Skeleton className="mx-2 h-7" />;
  }
  return (
    <>
      <RetryProblem error={error} onRetry={reload} className="space-y-2 px-2 py-1" />
      <PickRow
        icon={FileSpreadsheet}
        label={m.common_term_template()}
        value={props.config.reportId ?? ''}
        options={templates.map((one) => ({ value: one.id, label: one.name }))}
        onChange={(reportId) =>
          props.onChange({ ...props.config, data: 'report', show: 'table', reportId })
        }
      />
    </>
  );
}

const SHOWS: Source['shows'] = [
  'number',
  'spark',
  'line',
  'area',
  'bars',
  'column',
  'stack',
  'pie',
  'meter',
  'rank',
  'spread',
  'grid',
  'calendar',
  'delta',
  'lanes',
  'uptime',
  'table',
];

export const REPORT: Source = {
  key: 'report',
  label: m.common_term_report(),
  icon: Sheet,
  shows: SHOWS,
  many: SHOWS,
  defaults: { show: 'number', fields: [], only: {} },
  size: { w: 6, h: 4 },
  flush: (show) => show === 'table',
  useFields: () => [],
  Body,
  chart: START,
  Extra: ReportRows,
};
