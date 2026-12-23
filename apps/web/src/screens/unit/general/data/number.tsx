// A chart view's number: the figure top-left, the same figure over the earlier period it is
// compared with, and the figure day by day underneath when the card has the room. Line and bars
// cards set the same figure above their chart.

import { useEffect, useMemo, useState } from 'react';
import { api, type RanScreen, type RanWidget, type ReportResult, type Widget } from '@/api';
import { inUserUnits, readable } from '@/charts/cells';
import { Curve } from '@/charts/parts';
import { labelKey, measureKey, plainNumber, sliced } from '@/charts/rows';
import { Credits } from '@/components/domain/Credits';
import { periodText } from '@/components/domain/PeriodField';
import { Delta } from '@/components/ui/badge';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { Problem, RetryProblem } from '@/components/ui/notice';
import { addDays, type Period } from '@/domain/period';
import { runDays } from '@/domain/reports';
import { currentMeasurement, measureLabel } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { Scope } from './model';

/** Below this a line is a smudge, so a short card shows the figure alone. */
const TREND_MIN = 48;
/** Below this the figure, its unit and the change share one line: a card one row tall. */
export const STACK_MIN = 44;

/** The element's height as it changes; `start` until it is measured. */
export function useHeight(el: HTMLElement | null | undefined, start = 0) {
  const [height, setHeight] = useState(start);
  useEffect(() => {
    if (!el) return;
    const seen = new ResizeObserver(() => setHeight(el.clientHeight));
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);
  return height;
}

/** What an answer is for: the question and its units, leaving the period to change in place. */
export const runSubject = (widget: Widget, scope: Scope) =>
  JSON.stringify([widget.query, widget.view, scope.unitIds, scope.groupIds]);

export const shownFor = <T,>(answer: { subject: string; ran: T } | null, subject: string | null) =>
  answer && subject !== null && answer.subject === subject ? answer.ran : null;

/**
 * One widget asked about a scope's units over a period, every unit when it names none; nothing is
 * asked while `widget` is null. The server reads the scope's groups as their members.
 */
export function useRun(widget: Widget | null, scope: Scope, period: Period | null) {
  const { unitIds, groupIds } = scope;
  const [done, setDone] = useState<{ subject: string; ran: RanWidget | null } | null>(null);
  const [failure, setFailure] = useState<{ key: string; failed: string } | null>(null);
  // As text: a new object for the same question must not ask again.
  const subject = widget ? runSubject(widget, scope) : null;
  const asked = subject && period ? JSON.stringify([subject, period]) : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: asked stands for the widget and period
  useEffect(() => {
    if (!subject || !asked || !widget || !period) return;
    let live = true;
    const one = {
      ...widget,
      id: 'one',
      ...(widget.query ? { query: { ...widget.query, window: runDays(period) } } : {}),
    };
    api
      .post<RanScreen>('/dashboards/run', {
        definition: { widgets: [one] },
        ...runDays(period),
        unitIds,
        ...(groupIds?.length ? { groupIds } : {}),
      })
      .then((answer) => {
        if (!live) return;
        setDone({ subject, ran: answer.widgets[0] ?? null });
        setFailure(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setDone(null);
        setFailure({
          key: asked,
          failed: e instanceof Error ? e.message : m.unit_error_not_answered(),
        });
      });
    return () => {
      live = false;
    };
  }, [asked]);

  return {
    ran: period ? shownFor(done, subject) : null,
    failed: asked && failure?.key === asked ? failure.failed : null,
  };
}

export type Run = typeof useRun;

/** The whole period's cell: totals first, since a grouped question's first row is one bucket. */
const cellOf = (result: ReportResult | undefined, key: string | undefined) =>
  key ? (result?.totals?.[key] ?? result?.rows[0]?.[key]) : undefined;

/** The change from `before` to `now` in whole percent; none when there is nothing to compare with. */
export function changeOf(now: string | number | undefined, before: string | number | undefined) {
  const a = plainNumber(now);
  const b = plainNumber(before);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  const change = Math.round(((a - b) / Math.abs(b)) * 100);
  return change === 0 ? 0 : change;
}

/** Adds a zero row for every day of the period without one, for measures that add up. */
export function fillDays(
  result: ReportResult,
  field: string | undefined,
  period: Period,
  additive: boolean,
): ReportResult {
  if (!additive) return result;
  const measure = measureKey(result, field);
  const label = labelKey(result, measure);
  if (!measure || label !== 'day') return result;
  const { from, to } = runDays(period);
  if (from > to) return result;
  const rows = new Map(result.rows.map((row) => [String(row[label]), row]));
  const filled: ReportResult['rows'] = [];
  for (let ymd = from; ymd <= to; ymd = addDays(ymd, 1)) {
    filled.push(rows.get(ymd) ?? { [label]: ymd, [measure]: 0 });
  }
  return { ...result, rows: filled };
}

function Trend({
  result,
  field,
  period,
  additive,
}: {
  result: ReportResult;
  field: string | undefined;
  period: Period;
  additive: boolean;
}) {
  const { from, to } = period;
  const reading = currentMeasurement();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a period is its two ends
  const rows = useMemo(
    () => sliced(fillDays(inUserUnits(result), field, period, additive), field),
    [result, field, from, to, additive, reading],
  );
  /// One bucket is not a trend, and the figure above it already says what it is.
  if (rows.length < 2) return null;
  return <Curve rows={rows} bare />;
}

type Asked = {
  widget: Widget;
  scope: Scope;
  period: Period;
  /** The page's comparison; none when it is off. */
  earlier: Period | null;
  /** How the widget is answered: the report engine unless the card's data answers it itself. */
  use?: Run;
};

/**
 * The word set beside a figure: none when the figure already carries its unit (`readable` writes
 * "133.5 km") or the widget's title already says it ("driving" under "Driving time").
 */
function unitWord(title: string | undefined, field: string | undefined, label: string): string {
  if (field && /(Kmh|Km|Hours)$/.test(field)) return '';
  const word = measureLabel(field, label);
  return title?.toLowerCase().includes(word.toLowerCase()) ? '' : word;
}

/**
 * The whole period's figure, and with a comparison the earlier one, its dates and the change. A
 * number card leads with it; a line or bars sets it smaller above the chart.
 */
export function Headline({
  widget,
  scope,
  period,
  earlier,
  use = useRun,
  small = false,
  line = false,
}: Asked & { small?: boolean; line?: boolean }) {
  const now = use(widget, scope, period);
  const before = use(earlier ? widget : null, scope, earlier);

  if (now.failed) return <RetryProblem error={now.failed} className="px-2 py-1" />;
  if (!now.ran) return <Skeleton className="min-h-7 w-full" />;
  if (now.ran.error) return <Problem error={now.ran.error} />;
  const field = widget.view.field;
  const raw = cellOf(now.ran.answer, field);
  if (raw === undefined) return <EmptyState title={m.common_empty_nothing_in_period()} />;
  const label = unitWord(
    widget.title,
    field,
    now.ran.answer?.columns.find((c) => c.key === field)?.label ?? '',
  );
  const earlierRan = earlier && !before.failed ? before.ran : null;
  const shownBefore = earlierRan && cellOf(readable(earlierRan).answer, field);
  const change = changeOf(raw, earlierRan ? cellOf(earlierRan.answer, field) : undefined);
  const shown = cellOf(readable(now.ran).answer, field);
  const was =
    earlier && shownBefore !== undefined && shownBefore !== null
      ? `${shownBefore}${label ? ` ${label}` : ''} · ${periodText(earlier)}`
      : null;

  const credits = <Credits credits={now.ran.answer?.credits ?? []} className="truncate" />;

  if (line)
    return (
      <>
        <div
          className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap"
          title={was ?? undefined}
        >
          <p className="truncate text-figure leading-5 font-semibold tabular-nums">{shown}</p>
          <p className="min-w-0 flex-1 truncate text-label text-muted-foreground">{label}</p>
          {earlier && change !== null ? <Delta value={change} suffix="%" /> : null}
        </div>
        {credits}
      </>
    );

  return (
    // The figure shrinks with a narrow card, and its unit drops under it rather than cutting it off.
    <div className="@container flex min-w-0 flex-col gap-1.5 pt-0.5">
      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
        <p
          className={cn(
            'max-w-full truncate leading-none font-semibold whitespace-nowrap tabular-nums',
            small
              ? 'text-[length:clamp(var(--text-title),13cqw,var(--text-figure-lg))]'
              : 'text-[length:clamp(var(--text-figure-lg),19cqw,var(--text-hero))]',
          )}
        >
          {shown}
        </p>
        {label ? <p className="truncate text-label text-muted-foreground">{label}</p> : null}
      </div>
      {was === null ? null : (
        <p className="flex items-baseline gap-2 truncate text-label text-muted-foreground">
          <span className="truncate">{was}</span>
          {change !== null ? <Delta value={change} suffix="%" /> : null}
        </p>
      )}
      {credits}
    </div>
  );
}

export function NumberBody(props: Asked) {
  const { widget, scope, period, use = useRun } = props;
  const [box, setBox] = useState<HTMLElement | null>(null);
  const all = useHeight(box?.parentElement, STACK_MIN);
  const roomy = useHeight(box) >= TREND_MIN;
  // A grouped answer's first row is one bucket, not the period's figure, so the headline asks
  // ungrouped while the trend below stays by day.
  const whole = {
    ...widget,
    view: { ...widget.view, kind: 'number' as const },
    ...(widget.query ? { query: { ...widget.query, groupBy: undefined, sort: undefined } } : {}),
  };
  const byDay = widget.query && {
    ...widget,
    view: { ...widget.view, kind: 'line' as const },
    query: {
      ...widget.query,
      groupBy: [{ field: 'day' }],
      sort: [{ by: 'day', dir: 'asc' as const }],
    },
  };
  const trend = use(roomy ? (byDay ?? null) : null, scope, period);
  const agg = widget.query?.metrics?.[0]?.agg;
  const additive = agg === 'sum' || agg === 'count';

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <Headline {...props} widget={whole} line={all < STACK_MIN} />
      <div ref={setBox} className="min-h-0 flex-1">
        {roomy && !trend.failed && trend.ran?.answer ? (
          <Trend
            result={trend.ran.answer}
            field={widget.view.field}
            period={period}
            additive={additive}
          />
        ) : null}
      </div>
    </div>
  );
}
