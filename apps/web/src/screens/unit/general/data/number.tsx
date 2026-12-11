// A chart view's number: the figure top-left, the same figure over the earlier period it is
// compared with, and the figure day by day underneath when the card has the room. Line and bars
// cards set the same figure above their chart.

import { useEffect, useState } from 'react';
import { api, type RanScreen, type RanWidget, type ReportResult, type Widget } from '@/api';
import { readable } from '@/charts/cells';
import { Curve } from '@/charts/parts';
import { plainNumber, sliced } from '@/charts/rows';
import { periodText } from '@/components/domain/PeriodField';
import { Delta } from '@/components/ui/badge';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import type { Period } from '@/domain/period';
import { runDays } from '@/domain/reports';
import { measureLabel } from '@/format';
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

/**
 * One widget asked about a scope's units over a period, every unit when it names none; nothing is
 * asked while `widget` is null. The server reads the scope's groups as their members.
 */
export function useRun(widget: Widget | null, scope: Scope, period: Period | null) {
  const { unitIds, groupIds } = scope;
  const [ran, setRan] = useState<RanWidget | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The widget as text: a new object for the same question must not ask again.
  const asked =
    widget && period && JSON.stringify([widget.query, widget.view, period, unitIds, groupIds]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: asked stands for the widget and period
  useEffect(() => {
    setFailed(null);
    // The last answer stays while the next one is asked, so a new period does not blink.
    if (!widget || !period) return setRan(null);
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
      .then((answer) => live && setRan(answer.widgets[0] ?? null))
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

export type Run = typeof useRun;

/** The whole period's cell: totals first, since a grouped question's first row is one bucket. */
const cellOf = (result: ReportResult | undefined, key: string | undefined) =>
  key ? (result?.totals?.[key] ?? result?.rows[0]?.[key]) : undefined;

/** The change from `before` to `now` in whole percent; none when there is nothing to compare with. */
export function changeOf(now: string | number | undefined, before: string | number | undefined) {
  const a = plainNumber(now);
  const b = plainNumber(before);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return Math.round(((a - b) / Math.abs(b)) * 100);
}

function Trend({ result, field }: { result: ReportResult; field: string | undefined }) {
  const rows = sliced(result, field);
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

  if (now.failed) return <p className="text-label text-muted-foreground">{now.failed}</p>;
  if (!now.ran) return <Skeleton className="min-h-7 w-full" />;
  if (now.ran.error) return <p className="text-label text-danger">{now.ran.error}</p>;
  const field = widget.view.field;
  const raw = cellOf(now.ran.answer, field);
  if (raw === undefined) return <EmptyState title={m.common_empty_nothing_in_period()} />;
  const label = unitWord(
    widget.title,
    field,
    now.ran.answer?.columns.find((c) => c.key === field)?.label ?? '',
  );
  const shownBefore = before.ran && cellOf(readable(before.ran).answer, field);
  const change = changeOf(raw, before.ran ? cellOf(before.ran.answer, field) : undefined);
  const shown = cellOf(readable(now.ran).answer, field);
  const was =
    earlier && shownBefore !== undefined && shownBefore !== null
      ? `${[shownBefore, label].filter(Boolean).join(' ')} · ${periodText(earlier)}`
      : null;

  if (line)
    return (
      <div
        className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap"
        title={was ?? undefined}
      >
        <p className="truncate text-figure leading-5 font-semibold tabular-nums">{shown}</p>
        <p className="min-w-0 flex-1 truncate text-label text-muted-foreground">{label}</p>
        {change ? <Delta value={change} suffix="%" /> : null}
      </div>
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
          {change ? <Delta value={change} suffix="%" /> : null}
        </p>
      )}
    </div>
  );
}

export function NumberBody(props: Asked) {
  const { widget, scope, period, use = useRun } = props;
  const [box, setBox] = useState<HTMLElement | null>(null);
  const all = useHeight(box?.parentElement, STACK_MIN);
  const roomy = useHeight(box) >= TREND_MIN;
  // shortcut: days without a row are skipped, not drawn as zero; fill them if a gap ever misleads.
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

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <Headline {...props} line={all < STACK_MIN} />
      <div ref={setBox} className="min-h-0 flex-1">
        {roomy && trend.ran?.answer ? (
          <Trend result={trend.ran.answer} field={widget.view.field} />
        ) : null}
      </div>
    </div>
  );
}
