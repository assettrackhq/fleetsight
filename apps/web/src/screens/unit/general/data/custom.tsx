// A chart view: a number, a line, bars or a pie over the card's question, asked about the card's
// units over the page's period, and beside it the same question over the period the page compares
// it with.

import type { Widget } from '@/api';
import { readable } from '@/charts/cells';
import { Skeleton } from '@/components/ui/feedback';
import { m } from '@/paraglide/messages.js';
import { WidgetBody } from '../../../dashboards/views.tsx';
import { countOf, START, shown, sumOf } from './custom-panel';
import type { BodyProps } from './model';
import { Headline, NumberBody, type Run, useRun } from './number';

export { countOf, sumOf };

/** A Value card from before custom widgets, as the widget that answers the same. */
export function fromValue(value: unknown): Widget | null {
  const spec = value as { metric?: string } | null;
  if (spec?.metric === 'distance') return sumOf(m.unit_term_distance_driven(), 'distanceKm', 'km');
  if (spec?.metric === 'driving')
    return sumOf(m.unit_term_driving_time(), 'durationMin', m.unit_term_driving());
  if (spec?.metric === 'trips') return countOf(m.common_term_trips(), 'trips');
  if (spec?.metric === 'tasks') return countOf(m.common_term_tasks(), 'events');
  return null;
}

/** `use` answers the widget: the report engine unless the card's data answers it itself. */
export function ChartBody({
  scope,
  config,
  period,
  earlier,
  by,
  use = useRun,
}: BodyProps & { use?: Run }) {
  const widget = shown(config.widget ?? START, config.show, by);
  const now = use(config.show === 'number' ? null : widget, scope, period);
  const before = use(config.show === 'number' || !earlier ? null : widget, scope, earlier);
  if (config.show === 'number')
    return <NumberBody widget={widget} scope={scope} period={period} earlier={earlier} use={use} />;
  if (now.failed) return <p className="text-label text-muted-foreground">{now.failed}</p>;
  if (!now.ran) return <Skeleton className="h-full min-h-7 w-full" />;
  // The figure is the whole period's, asked ungrouped: a grouped answer's totals do not hold every
  // measure (an average of the buckets is not the period's average).
  const whole = {
    ...widget,
    view: { kind: 'number' as const, field: widget.view.field },
    ...(widget.query ? { query: { ...widget.query, groupBy: undefined, sort: undefined } } : {}),
  };
  const body = <WidgetBody ran={readable(now.ran)} before={before.ran?.answer} />;
  /// A spark carries its own figure, lanes are spans with no measure to add up, and the uptime
  /// table counts its own cameras.
  if (['spark', 'lanes', 'uptime'].includes(widget.view.kind)) return body;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <Headline small widget={whole} scope={scope} period={period} earlier={earlier} use={use} />
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}
