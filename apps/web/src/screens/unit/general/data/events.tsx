// Events: what the unit did over the period, read as the chronology reads it: its summary on top,
// then the same legs as its list, or every trip, stop and task as a row of a table.

import { type ReactNode, useMemo } from 'react';
import { type EventRow, type People, type Trips, type Unit, useLoad } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { PURPOSE } from '@/components/domain/modules/feed.js';
import { DayHead } from '@/components/domain/modules/parts.js';
import { periodText } from '@/components/domain/PeriodField';
import { History, Route } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ScrollArea } from '@/components/ui/scroll';
import { type Column, DataTable } from '@/components/ui/table';
import { CARD_ORDER } from '@/domain/cardOrder';
import { CARD_META, eventName } from '@/domain/meta';
import { type Period, useSpan } from '@/domain/period';
import { day, dist, span, speed, stamp } from '@/format';
import { m } from '@/paraglide/messages.js';
import { DayLegs, KINDS, type Leg, type LegKind, legsOf, onlyKinds } from '../../chronology/list';
import { writeOpen } from '../../chronology/open';
import { useAllEvents } from '../../load';
import { ChartBody } from './custom';
import { ChartRows, charted, START } from './custom-panel';
import {
  type BodyProps,
  type Config,
  type Field,
  keeps,
  type Only,
  picked,
  type Scope,
  type Source,
  unitsQuery,
} from './model';

type Event = EventRow['event'];
type Trip = Extract<Leg, { kind: 'trip' }>['trip'];
type Stop = Extract<Leg, { kind: 'stop' }>;

const FIELDS: Field[] = [
  { key: 'distance', label: m.common_term_distance() },
  { key: 'duration', label: m.common_term_duration() },
  { key: 'maxSpeed', label: m.common_term_max_speed() },
  { key: 'avgSpeed', label: m.common_term_average_speed() },
  { key: 'route', label: m.unit_field_from_and_to() },
  { key: 'purpose', label: m.common_term_purpose() },
  { key: 'note', label: m.common_term_note() },
  { key: 'type', label: m.unit_field_task_type() },
  { key: 'status', label: m.common_term_status() },
  { key: 'assignee', label: m.common_term_assignee() },
  { key: 'place', label: m.unit_term_place() },
];

const TASK_ONLY = new Set(['type', 'status', 'assignee']);
export const TASK_FIELDS = FIELDS.filter((f) => TASK_ONLY.has(f.key) || f.key === 'place');

const lasted = (t: Trip) => Date.parse(t.end) - Date.parse(t.begin);

export type Who = (id: string | null) => string;
type Value = ReactNode | number | string | null;

export type Row =
  | { id: string; at: string; kind: 'trip'; trip: Trip }
  | { id: string; at: string; kind: 'stop'; stop: Stop }
  | { id: string; at: string; kind: 'task'; task: Event };

const byTrip =
  (pick: (t: Trip) => number) =>
  (r: Row): number | null =>
    r.kind === 'trip' ? pick(r.trip) : null;

/** Each field's value for a trip, a stop and a task; a field a row does not have is left out. */
const CELLS: Record<
  string,
  {
    trip?: (t: Trip) => Value;
    stop?: (s: Stop) => Value;
    task?: (e: Event, who: Who) => Value;
    sort?: (r: Row) => string | number | null;
  }
> = {
  distance: { trip: (t) => dist(t.distanceKm), sort: byTrip((t) => t.distanceKm) },
  duration: {
    trip: (t) => span(lasted(t)),
    stop: (s) => (s.until && s.fromKnown ? span(Date.parse(s.until) - Date.parse(s.at)) : null),
    sort: (r) => {
      if (r.kind === 'trip') return lasted(r.trip);
      if (r.kind === 'stop' && r.stop.until && r.stop.fromKnown)
        return Date.parse(r.stop.until) - Date.parse(r.stop.at);
      return null;
    },
  },
  maxSpeed: { trip: (t) => speed(t.maxSpeedKmh), sort: byTrip((t) => t.maxSpeedKmh) },
  avgSpeed: { trip: (t) => speed(t.avgSpeedKmh), sort: byTrip((t) => t.avgSpeedKmh) },
  route: { trip: (t) => [t.startAddress, t.endAddress].filter(Boolean).join(' → ') || null },
  purpose: { trip: (t) => (t.purpose ? PURPOSE[t.purpose] : null) },
  note: { trip: (t) => t.note },
  type: { task: (e) => eventName(e.type, e.detail) },
  status: {
    task: (e) => (
      <Badge tone={CARD_META[e.reviewStatus].tone}>{CARD_META[e.reviewStatus].label}</Badge>
    ),
    sort: (r) => (r.kind === 'task' ? CARD_ORDER.indexOf(r.task.reviewStatus) : null),
  },
  assignee: { task: (e, who) => who(e.assigneeId) },
  place: { trip: (t) => t.endAddress, stop: (s) => s.place, task: (e) => e.address },
};

/** The legs of the chronology: trips and parking are events, tasks a source of their own. */
export const EVENT_KINDS: LegKind[] = ['trip', 'stop'];

const kindsOf = (config: Config, allowed: LegKind[]): LegKind[] => {
  const kept = (config.only.kind ?? []).filter((k) => allowed.includes(k as LegKind));
  return kept.length ? (kept as LegKind[]) : allowed;
};

/** The legs the card keeps: its task status and type narrow the tasks, then its kinds the legs. */
function keptLegs(legs: Leg[], config: Config, allowed: LegKind[]): Leg[] {
  const narrowed = legs.map((leg) => ({
    ...leg,
    events: leg.events.filter(
      (e) => keeps(config, 'status', e.reviewStatus) && keeps(config, 'type', e.type),
    ),
  }));
  return onlyKinds(narrowed, kindsOf(config, allowed));
}

const KIND_LABEL: Record<LegKind, string> = {
  trip: m.common_term_trip(),
  stop: m.unit_term_parking(),
  task: m.unit_term_task(),
};

/** One row per kept trip, stop and task, newest first. A leg kept only for its tasks has no row. */
export function rowsOf(legs: Leg[], kinds: LegKind[]): Row[] {
  return legs.flatMap((leg): Row[] => {
    const own: Row[] = !kinds.includes(leg.kind)
      ? []
      : leg.kind === 'trip'
        ? [
            {
              id: writeOpen({ kind: 'trip', id: leg.trip.begin }),
              at: leg.at,
              kind: 'trip',
              trip: leg.trip,
            },
          ]
        : [{ id: writeOpen({ kind: 'stop', at: leg.key }), at: leg.at, kind: 'stop', stop: leg }];
    const tasks = [...leg.events]
      .reverse()
      .map((e): Row => ({ id: e.id, at: e.occurredAt, kind: 'task', task: e }));
    return [...own, ...tasks].sort((a, b) => b.at.localeCompare(a.at));
  });
}

function cellOf(row: Row, key: string, who: Who): ReactNode {
  const cell = CELLS[key];
  const value =
    row.kind === 'trip'
      ? cell?.trip?.(row.trip)
      : row.kind === 'stop'
        ? cell?.stop?.(row.stop)
        : cell?.task?.(row.task, who);
  return value ?? '—';
}

export function columnsOf(config: Config, who: Who, kinds: LegKind[]): Column<Row>[] {
  const kind: Column<Row> = {
    key: 'kind',
    header: m.common_term_type(),
    cell: (r) => KIND_LABEL[r.kind],
    sort: (r) => r.kind,
  };
  return [
    ...(kinds.length > 1 ? [kind] : []),
    { key: 'begin', header: m.common_term_start(), cell: (r) => stamp(r.at), sort: (r) => r.at },
    ...picked(FIELDS, config.fields).map((f): Column<Row> => {
      const sort = CELLS[f.key]?.sort;
      return {
        key: f.key,
        header: f.label,
        className: ['route', 'note', 'place'].includes(f.key) ? 'max-w-60 truncate' : undefined,
        cell: (r) => cellOf(r, f.key, who),
        sort:
          sort ??
          ((r) => {
            const v = cellOf(r, f.key, who);
            return typeof v === 'string' ? v : null;
          }),
      };
    }),
  ];
}

/** The chronology's own summary over the period: distance, driving and parked. */
function Summary({ trips, period }: { trips: Trip[]; period: Period }) {
  if (!trips.length || !period.from) return null;
  const ymd = day(new Date(period.from));
  const oneDay = ymd === day(new Date(period.to));
  return <DayHead ymd={ymd} title={oneDay ? undefined : periodText(period)} trips={trips} />;
}

function Body(props: BodyProps) {
  return charted(props.config.show) ? (
    <ChartBody {...props} />
  ) : (
    <Rows {...props} allowed={EVENT_KINDS} />
  );
}

/** The chronology of the period, kept to the kinds of legs a source shows: one unit's. */
export function Rows({
  scope,
  config,
  period,
  trips: given,
  go,
  allowed,
}: BodyProps & { allowed: LegKind[] }) {
  const unit = scope.unit as Unit;
  const { from, to } = period;
  const { data: loaded, error: tripsError } = useLoad<Trips>(
    given ? null : `/vehicles/${unit.id}/trips?from=${from}&to=${to}`,
  );
  const trips = given ?? loaded;
  const { data: events, error: eventsError } = useAllEvents(
    `/events?unit=${unit.id}&from=${from}&to=${to}&pageSize=${PAGE_SIZE.period}`,
    POLL_MS.slow,
    'events',
  );
  const { data: people, error: peopleError } = useLoad<People>('/users', POLL_MS.slow);
  const legs = useMemo(
    () =>
      keptLegs(
        legsOf(
          trips?.trips ?? [],
          (events ?? []).map((r) => r.event),
        ),
        config,
        allowed,
      ),
    [trips, events, config, allowed],
  );
  const loadError = (given ? null : tripsError) ?? eventsError;
  if (!loadError && (!trips || !events)) return <Skeletons n={4} className={ROW_SKELETON} />;
  if (!trips || !events)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Problem error={loadError ?? peopleError} />
      </div>
    );
  const empty = <EmptyState icon={<Route />} title={m.common_empty_nothing_in_period()} />;
  const who: Who = (id) => people?.users.find((u) => u.id === id)?.name ?? '—';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Problem error={loadError ?? peopleError} />
      {allowed.includes('trip') ? <Summary trips={trips.trips} period={period} /> : null}
      {config.show === 'table' ? (
        <DataTable
          height="min-h-0 flex-1"
          rows={rowsOf(legs, kindsOf(config, allowed))}
          columns={columnsOf(config, who, kindsOf(config, allowed))}
          onRowClick={(r) => go('chronology', r.id)}
          empty={empty}
        />
      ) : legs.length ? (
        <ScrollArea className="min-h-0 flex-1">
          <DayLegs
            legs={legs}
            people={people}
            trip={null}
            onTrip={(t) =>
              go('chronology', t ? writeOpen({ kind: 'trip', id: t.begin }) : undefined)
            }
            event={null}
            onEvent={(id) => go('chronology', id)}
            onStop={(key) => go('chronology', writeOpen({ kind: 'stop', at: key }))}
          />
        </ScrollArea>
      ) : (
        empty
      )}
    </div>
  );
}

export const STATUS: Only = {
  key: 'status',
  label: m.common_term_status(),
  options: CARD_ORDER.map((s) => ({ value: s, label: CARD_META[s].label })),
};

/** The task types the scope's units have had in the period the cards show. */
export function useTaskTypes(scope: Scope): Only {
  const { from, to } = useSpan().period;
  const { data } = useAllEvents(
    `/events?${unitsQuery(scope)}&from=${from}&to=${to}&pageSize=${PAGE_SIZE.period}`,
  );
  const types = useMemo(() => [...new Set((data ?? []).map((r) => r.event.type))].sort(), [data]);
  return {
    key: 'type',
    label: m.common_term_type(),
    named: eventName,
    options: types.map((t) => ({ value: t, label: eventName(t) })),
  };
}

const SHOWN_KINDS: Only[] = [
  {
    key: 'kind',
    label: m.unit_select_group_show(),
    options: KINDS.filter((k) => EVENT_KINDS.includes(k.value)),
  },
];

export const EVENTS: Source = {
  key: 'events',
  label: m.unit_title_trips_and_stops(),
  icon: History,
  shows: ['list', 'table', 'number', 'line', 'bars'],
  // Trips are read a unit at a time; across many units only the report engine's charts answer.
  many: ['number', 'line', 'bars'],
  defaults: { show: 'list', fields: ['distance', 'duration', 'route'], only: {} },
  size: { w: 3, h: 4 },
  flush: (show) => !charted(show),
  useFields: () => FIELDS.filter((f) => !TASK_ONLY.has(f.key)),
  useOnly: () => SHOWN_KINDS,
  Body,
  chart: START,
  Extra: ChartRows,
};
