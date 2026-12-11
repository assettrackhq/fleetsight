// Report: any question the report engine answers, over the card's units and the page's period, as
// a number, a line, bars, a pie or its table. A dashboard from before cards is made of these. A card
// holding `reportId` shows a kept template instead, always as its table, and follows its edits.

import { useEffect, useState } from 'react';
import { api, type RanScreen, type RanWidget } from '@/api';
import { FileSpreadsheet, Sheet } from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { PickRow } from '@/components/ui/setting-rows';
import type { Period } from '@/domain/period';
import { runDays, useReportTemplates } from '@/domain/reports';
import { m } from '@/paraglide/messages.js';
import { WidgetBody } from '../../../dashboards/views.tsx';
import { ChartBody } from './custom';
import { ChartRows, START, shown } from './custom-panel';
import type { BodyProps, Config, ExtraProps, Scope, Source } from './model';
import { useRun } from './number';

function TableBody({ scope, config, period, by }: BodyProps) {
  const widget = shown(config.widget ?? START, 'table', by);
  const { ran, failed } = useRun(widget, scope, period);
  if (failed) return <p className="text-label text-muted-foreground">{failed}</p>;
  if (!ran) return <Skeleton className="h-full min-h-7 w-full" />;
  return <WidgetBody ran={ran} />;
}

/**
 * A kept template over a scope and a period, run the way a saved screen runs it — the server reads
 * the template by id on every run — so the card, a shared link and a print draw the same table.
 */
export function useTemplateRun(reportId: string | undefined, scope: Scope, period: Period | null) {
  const { unitIds, groupIds } = scope;
  const [ran, setRan] = useState<RanWidget | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const asked = reportId && period && JSON.stringify([reportId, period, unitIds, groupIds]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: asked stands for the run's inputs
  useEffect(() => {
    setFailed(null);
    if (!reportId || !period) return setRan(null);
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
        setRan(one);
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

  return { ran, failed };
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

/** A card's template; a card from before templates keeps the chart rows it was built with. */
function ReportRows(props: ExtraProps) {
  const { templates } = useReportTemplates(!props.config.widget);
  if (props.config.widget) return <ChartRows {...props} />;
  return (
    <PickRow
      icon={FileSpreadsheet}
      label={m.common_term_template()}
      value={props.config.reportId ?? ''}
      options={(templates ?? []).map((one) => ({ value: one.id, label: one.name }))}
      onChange={(reportId) =>
        props.onChange({ ...props.config, data: 'report', show: 'table', reportId })
      }
    />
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
