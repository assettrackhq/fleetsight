// A chart view's question, asked the short way: which data, what measure, by which stretch of time,
// and the narrowings. The unit is fixed, so it is never a field a person may pick or filter on.

import { useState } from 'react';
import {
  type FieldCatalog,
  type SpecField,
  type SpecFilter,
  useLoad,
  type ViewKind,
  type Widget,
} from '@/api';
import { Hash, Layers, ListFilter, Sigma, Split } from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { RetryProblem } from '@/components/ui/notice';
import { MenuRow, PickRow } from '@/components/ui/setting-rows';
import { TIMES, type Time } from '@/domain/grouping';
import { m } from '@/paraglide/messages.js';
import { sourceLabel } from '../../../reports/spec';
import { filterSummary, isCondition, WidgetFilters } from './filters';
import type { ExtraProps, Show } from './model';

/** Rewritten to the tab's period when asked, so what is stored here never matters. */
const ANY = { from: '', to: '' };
const TRIP = [{ field: 'kind', op: '=', value: 'trip' }];

export const sumOf = (title: string, field: string, label: string): Widget => ({
  title,
  layout: { x: 0, y: 0, w: 3, h: 2 },
  query: {
    source: 'trips',
    window: ANY,
    filter: TRIP,
    metrics: [{ field, agg: 'sum', as: field, label, align: 'right' }],
  },
  view: { kind: 'number', field },
});

export const countOf = (
  title: string,
  source: string,
  label: string = m.common_term_count(),
): Widget => ({
  title,
  layout: { x: 0, y: 0, w: 3, h: 2 },
  query: {
    source,
    window: ANY,
    metrics: [{ field: 'unitId', agg: 'count', as: 'rows', label, align: 'right' }],
  },
  view: { kind: 'number', field: 'rows' },
});

/** What an events chart asks until it is told otherwise. */
export const START = sumOf(m.common_term_distance(), 'distanceKm', m.common_term_distance());

const sourceLabelOf = (source: string) => {
  if (source === 'zoneVisits') return m.unit_term_zone_visits();
  if (source === 'stops') return m.unit_term_stops();
  return sourceLabel(source);
};

export const AGG_NAME: Record<string, string> = {
  sum: m.unit_select_agg_sum(),
  count: m.common_term_count(),
  avg: m.unit_select_agg_avg(),
  max: m.unit_select_agg_max(),
  min: m.unit_select_agg_min(),
};
export const aggsOf = (catalog: FieldCatalog) => catalog.aggs.filter((agg) => agg in AGG_NAME);

const UNIT_KEYS = new Set(['unit', 'unitId']);
const ONE_UNIT_KEYS = new Set(['unit', 'unitId', 'unitGroup']);
/** Every field but the unit's own: the card is about one unit already. */
export const freeOf = (fields: SpecField[], oneUnit = false) =>
  fields.filter((f) => !(oneUnit ? ONE_UNIT_KEYS : UNIT_KEYS).has(f.key));
export const measuresOf = (fields: SpecField[]) =>
  fields.filter((f) => f.kind === 'measure' && f.shape !== 'stamp');

/** What a chart is split by: nothing, time (which follows the page), or a dimension's key. */
export type GroupBy = 'none' | Time | string;
export type Ask = {
  source: string;
  agg: string;
  field: string;
  group: GroupBy;
  filter: SpecFilter[];
};

/** A day grouped by its own bucket or a coarser one; the day itself names no granularity. */
const byTime = (time: Time) => ({
  groupBy: [{ field: 'day', ...(time === 'day' ? {} : { granularity: time }) }],
  sort: [{ by: 'day', dir: 'asc' as const }],
});

/** The short question a stored widget asks. */
export function askOf(widget: Widget): Ask {
  const query = widget.query;
  const metric = query?.metrics?.[0];
  const by = query?.groupBy?.[0];
  const time = TIMES.find((t) => t === (by?.granularity ?? 'day'));
  return {
    source: query?.source ?? 'trips',
    agg: metric?.agg ?? 'count',
    field: metric?.field ?? 'unitId',
    group: !by ? 'none' : by.field === 'day' && time ? time : by.field,
    filter: query?.filter ?? [],
  };
}

/** The widget a short question stands for, over the given source's fields. */
export function build(ask: Ask, fields: SpecField[], prev?: Widget): Widget {
  const measure = measuresOf(fields).find((f) => f.key === ask.field) ?? measuresOf(fields)[0];
  // A measure the source does not have falls to its first one, and a source with none counts.
  const count = ask.agg === 'count' || !measure;
  const as = count ? 'rows' : (measure?.key ?? 'rows');
  const rawLabel = count ? m.common_term_count() : (measure?.label ?? as);
  const rawTitle = count
    ? sourceLabelOf(ask.source)
    : m.unit_text_agg_of({ agg: AGG_NAME[ask.agg] ?? ask.agg, field: rawLabel });
  const before = prev ? askOf(prev) : null;
  // An edit that keeps the source and measure keeps the card's own title and measure label.
  const keep =
    before?.source === ask.source && before.agg === ask.agg && before.field === ask.field;
  const title = keep ? (prev?.title ?? rawTitle) : rawTitle;
  const label = keep ? (prev?.query?.metrics?.[0]?.label ?? rawLabel) : rawLabel;
  const time = TIMES.find((t) => t === ask.group);
  const split = ask.group;
  const type =
    !time && fields.some((f) => f.key === split && f.kind === 'dimension') ? split : undefined;
  const hasDay = fields.some((f) => f.key === 'day');
  return {
    title,
    layout: { x: 0, y: 0, w: 3, h: 2 },
    query: {
      source: ask.source,
      window: ANY,
      ...(ask.filter.length > 0 ? { filter: ask.filter } : {}),
      metrics: [
        {
          field: count ? 'unitId' : as,
          agg: count ? 'count' : ask.agg,
          as,
          label,
          align: 'right',
        },
      ],
      ...(time && hasDay ? byTime(time) : {}),
      ...(type ? { groupBy: [{ field: type }] } : {}),
    },
    view: { kind: 'number', field: as },
  };
}

const KIND: Partial<Record<Show, ViewKind>> = {
  number: 'number',
  bars: 'bar',
  line: 'line',
  table: 'table',
  pie: 'pie',
  stack: 'stack',
  meter: 'meter',
  rank: 'rank',
  spread: 'spread',
  grid: 'grid',
  delta: 'delta',
  column: 'column',
  area: 'area',
  spark: 'spark',
  calendar: 'calendar',
  lanes: 'lanes',
  uptime: 'uptime',
};
/// Lanes are absent too: they read the rows themselves, one interval each, never a grouping.
const BY_TIME = new Set<Show>(['bars', 'line', 'column', 'spark', 'calendar']);
export const isChart = (show: Show) => BY_TIME.has(show);
/// A form that reads a second grouping level keeps the split the question was asked with, so it is
/// not in `isChart`: moved onto time, it would have nothing left to band by.
/** The views that draw a widget's answer rather than the data's own rows. */
export const charted = (show: Show) => show !== 'table' && show in KIND;

/**
 * The widget as the card draws it: the view the card's Show picks, a line or bars split by time (or
 * not split at all) along the page's stretch of time, one split by type or unit on its own split, and
 * a condition still being typed left out.
 */
export function shown(widget: Widget, show: Show, by: Time = 'day'): Widget {
  const query = widget.query;
  const field = query?.metrics?.[0]?.as ?? widget.view.field;
  const view = { kind: KIND[show] ?? 'number', ...(field ? { field } : {}) };
  if (!query) return { ...widget, view };
  const filter = query.filter?.filter(
    (c) => !isCondition(c) || (c.value !== '' && c.value !== undefined),
  );
  return {
    ...widget,
    view,
    query: {
      ...query,
      ...(filter ? { filter } : {}),
      ...(isChart(show) && byTimeOf(query) ? byTime(by) : {}),
    },
  };
}

/** A question the page's grouping moves: split by time, or not split at all. */
const byTimeOf = (query: NonNullable<Widget['query']>) => {
  const first = query.groupBy?.[0];
  return !first || first.field === 'day';
};

/** How many leading conditions are the trips preset's own `kind = trip`, which the panel keeps out of sight. */
export const carriedOf = (widget: Widget | undefined) => {
  const first = widget?.query?.filter?.[0];
  const trip = TRIP[0];
  return widget?.query?.source === 'trips' &&
    first &&
    trip &&
    isCondition(first) &&
    isCondition(trip) &&
    first.field === trip.field &&
    first.op === trip.op &&
    first.value === trip.value
    ? 1
    : 0;
};

/** What a report chart may be split by: nothing, time, or any dimension but the day. */
const splitsOf = (fields: SpecField[]) => [
  { value: 'none', label: m.common_badge_none() },
  ...(fields.some((f) => f.key === 'day') ? [{ value: 'day', label: m.common_term_time() }] : []),
  ...fields
    .filter((f) => f.kind === 'dimension' && f.key !== 'day')
    .map((f) => ({ value: f.key, label: f.label })),
];

/** The report sources each kind of data's charts may ask, the one they start from first. */
const FROM: Record<string, string[]> = { events: ['trips'], tasks: ['events'], video: ['media'] };

/** The rows of a chart the report engine answers. */
export function ChartRows({ scope, config, onChange }: ExtraProps) {
  const { data: catalog, error, reload } = useLoad<FieldCatalog>('/reports/fields');
  const widget = config.widget ?? START;
  // Read at mount and on a source pick, so a condition a person types into `kind = trip` stays shown.
  const [opened, setOpened] = useState(() => carriedOf(widget));
  const carried = Math.min(opened, carriedOf(widget));

  if (!catalog)
    return error ? (
      <RetryProblem error={error} onRetry={reload} className="flex flex-col items-start gap-2" />
    ) : (
      <Skeleton className="h-24 w-full" />
    );
  // A report card asks any source; a card of other data, the sources that data is.
  const from =
    config.data === 'report' ? catalog.sources.map((s) => s.source) : (FROM[config.data] ?? []);
  const ask = askOf(widget);
  const fieldsOf = (source: string) =>
    catalog.sources.find((s) => s.source === source)?.fields ?? [];
  const fields = fieldsOf(ask.source);
  const measures = measuresOf(fields);
  const free = freeOf(fields, Boolean(scope.unit));
  const kept = ask.filter.slice(0, carried);
  const own = ask.filter.slice(carried);
  const conditions = own.filter(isCondition);
  const branches = own.filter((one) => !isCondition(one));
  const set = (patch: Partial<Ask>) => {
    const next = { ...ask, ...patch };
    onChange({ ...config, widget: build(next, fieldsOf(next.source), widget) });
  };
  const pick = (source: string) => {
    // Trips start where the built-in Distance does; any other source counts its rows.
    const next =
      source === 'trips'
        ? { ...askOf(START), group: ask.group }
        : { source, agg: 'count', field: '', group: ask.group, filter: [] };
    const made = build(next, fieldsOf(source));
    setOpened(carriedOf(made));
    onChange({ ...config, widget: made });
  };

  return (
    <>
      {from.length > 1 ? (
        <PickRow
          icon={Layers}
          label={m.common_term_source()}
          value={ask.source}
          options={from.map((source) => ({ value: source, label: sourceLabelOf(source) }))}
          onChange={pick}
        />
      ) : null}
      <PickRow
        icon={Sigma}
        label={m.unit_field_measure()}
        value={ask.agg}
        options={aggsOf(catalog)
          .filter((agg) => agg === 'count' || measures.length > 0)
          .map((agg) => ({ value: agg, label: AGG_NAME[agg] ?? agg }))}
        onChange={(agg) => set({ agg })}
      />
      {ask.agg === 'count' ? null : (
        <PickRow
          icon={Hash}
          label={m.unit_field_of()}
          value={ask.field}
          options={measures.map((f) => ({ value: f.key, label: f.label }))}
          onChange={(field) => set({ field })}
        />
      )}
      {config.data === 'report' && config.show !== 'number' ? (
        <PickRow
          icon={Split}
          label={m.unit_field_split_by()}
          value={TIMES.some((t) => t === ask.group) ? 'day' : ask.group}
          options={splitsOf(scope.unit ? free : fields)}
          onChange={(group) => set({ group })}
        />
      ) : null}
      <MenuRow
        icon={ListFilter}
        label={m.common_term_filter()}
        value={filterSummary(own, free)}
        disabled={free.length === 0}
        className="w-max max-w-[min(32rem,calc(100vw-1rem))] p-3"
        look="editor"
      >
        {() => (
          <WidgetFilters
            conditions={conditions}
            setConditions={(filter) => set({ filter: [...kept, ...branches, ...filter] })}
            fields={free}
            catalog={catalog}
          />
        )}
      </MenuRow>
    </>
  );
}
