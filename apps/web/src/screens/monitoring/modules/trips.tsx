import {
  type DayCounts,
  type EventRow,
  type People,
  type Trip,
  type Trips,
  type Unit,
  useLoad,
} from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import {
  Beat,
  DayFeed,
  eventLine,
  KINDS,
  KINDS_KEY,
  type Kind,
  TIMELINE_DAYS,
} from '@/components/domain/modules/feed.js';
import { DayBar, DayHead } from '@/components/domain/modules/parts.js';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { MenuCheck } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { type Column, ColumnPicker, DataTable, useShownColumns } from '@/components/ui/table';
import { CARD_META, eventName } from '@/domain/meta';
import { addDays, ofDay, type When } from '@/domain/period';
import { MINUTE_MS, todayYmd } from '@/domain/time';
import { ago, dist, span, speed, spotOf, stamp } from '@/format';
import { cn } from '@/lib/cn';
import { type Codec, commaList, usePersisted } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { DayLegs, legsOf } from '../../unit/chronology/list.js';
import { useAllEvents, useQuery } from '../../unit/load.js';

export function TripsModule({
  unit,
  when,
  trip,
  onTrip,
  event,
  onEvent,
  onCursor,
}: {
  unit: Unit;
  when: When;
  trip: Trip | null;
  onTrip: (trip: Trip | null) => void;
  /** The event open in the pane beside this one. */
  event: string | null;
  onEvent: (id: string) => void;
  /** Where a picked event happened, marked on the map. */
  onCursor: (point: { lat: number; lon: number } | null) => void;
}) {
  const [kinds, setKinds] = usePersisted(KINDS_KEY, 'trip,event', commaList as Codec<Kind[]>);
  const toggle = (k: Kind) =>
    setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]);
  // Which days of the feed's reach hold anything, read up front: most days are empty, and a read
  // per day made each one flash in and collapse while the feed walked back through all of them.
  // Two reads, because the day strip's route answers at most 31 days at once.
  const today = todayYmd();
  const half = TIMELINE_DAYS / 2;
  const recent = useQuery<DayCounts>(
    `/vehicles/${unit.id}/days?from=${addDays(today, 1 - half)}&to=${today}`,
    POLL_MS.slow,
  );
  const older = useQuery<DayCounts>(
    `/vehicles/${unit.id}/days?from=${addDays(today, 1 - TIMELINE_DAYS)}&to=${addDays(today, -half)}`,
    POLL_MS.slow,
  );
  const countsError = recent.error ?? older.error;
  const failed = countsError !== null;
  const counts =
    recent.data && older.data
      ? new Map(
          [...recent.data.days, ...older.data.days].map((d) => [
            d.day,
            (kinds.includes('trip') && d.trips > 0) || (kinds.includes('event') && d.events > 0),
          ]),
        )
      : null;
  const quiet = !failed && counts !== null && ![...counts.values()].some(Boolean);
  return (
    <>
      {countsError ? (
        <div className="px-4 py-2">
          <Problem error={countsError} />
        </div>
      ) : null}
      <DayFeed
        unit={unit}
        when={when}
        empty={
          quiet ? (
            <EmptyState
              title={m.monitoring_empty_timeline_quiet({ days: TIMELINE_DAYS })}
              text={
                unit.lastSeenAt
                  ? m.monitoring_text_last_message({ when: ago(unit.lastSeenAt) })
                  : m.monitoring_text_no_message_yet()
              }
            />
          ) : undefined
        }
        calendarFooter={
          <div className="mt-2 border-t border-border pt-2">
            <p className="px-2 pb-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">
              {m.common_button_show()}
            </p>
            {KINDS.map((k) => {
              const on = kinds.includes(k.key);
              return (
                <MenuCheck
                  key={k.key}
                  checked={on}
                  onChange={() => toggle(k.key)}
                  label={
                    <>
                      <span className={cn('size-2.5 rounded-full', k.dot)} />
                      {k.label}
                    </>
                  }
                />
              );
            })}
          </div>
        }
        day={(d, register) => (
          <TimelineDay
            key={d}
            unit={unit}
            ymd={d}
            kinds={kinds}
            held={failed ? true : counts ? (counts.get(d) ?? true) : undefined}
            trip={trip}
            onTrip={onTrip}
            event={event}
            onEvent={(e) => {
              onCursor(spotOf(e.position));
              onEvent(e.id);
            }}
            register={register}
          />
        )}
      />
    </>
  );
}

function TimelineDay({
  unit,
  ymd,
  kinds,
  held,
  trip,
  onTrip,
  event,
  onEvent,
  register,
}: {
  unit: Unit;
  ymd: string;
  kinds: Kind[];
  /** Whether the day counts say this day holds anything; unknown while they load. */
  held: boolean | undefined;
  trip: Trip | null;
  onTrip: (trip: Trip | null) => void;
  event: string | null;
  onEvent: (event: EventRow['event']) => void;
  register: (el: HTMLElement | null) => void;
}) {
  const period = ofDay(ymd);
  // While the counts load only today reads, so nothing further down flashes in.
  const reads = held ?? ymd === todayYmd();
  const { data, error: tripsError } = useLoad<Trips>(
    reads && kinds.includes('trip')
      ? `/vehicles/${unit.id}/trips?from=${period.from}&to=${period.to}`
      : null,
    // A purpose set on an event card of a trip reaches its line here without a reload.
    MINUTE_MS,
  );
  const { data: events, error: eventsError } = useAllEvents(
    reads && kinds.includes('event')
      ? `/events?unit=${unit.id}&from=${period.from}&to=${period.to}&pageSize=${PAGE_SIZE.period}`
      : null,
    POLL_MS.slow,
  );
  const { data: people, error: peopleError } = useLoad<People>(
    reads && kinds.includes('event') ? '/users' : null,
    POLL_MS.slow,
  );
  const error =
    (kinds.includes('trip') ? tripsError : null) ??
    (kinds.includes('event') ? (eventsError ?? peopleError) : null);
  const loading =
    (kinds.includes('trip') && !data && !tripsError) ||
    (kinds.includes('event') && !events && !eventsError);
  const dayTrips = kinds.includes('trip') ? (data?.trips ?? []) : [];
  const dayEvents = kinds.includes('event') ? (events ?? []) : [];
  const tasks = dayEvents.map((r) => r.event);
  // Without trips there are no legs to hang events on, so they stand as a plain list.
  const legs = kinds.includes('trip') ? legsOf(dayTrips, tasks) : [];
  const flat = kinds.includes('trip')
    ? []
    : tasks.map((e) => (
        <Beat
          key={e.id}
          at={e.occurredAt}
          dot="event"
          active={e.id === event}
          onClick={() => onEvent(e)}
          title={eventName(e.type)}
          line={eventLine(e, people)}
          aside={
            <Badge tone={CARD_META[e.reviewStatus].tone}>{CARD_META[e.reviewStatus].label}</Badge>
          }
        />
      ));

  // A day with nothing to show takes no room; it stays in the list so the strip can scroll to it.
  if (!reads || (!loading && !error && legs.length === 0 && flat.length === 0))
    return <section ref={register} data-day={ymd} />;
  return (
    <section ref={register} data-day={ymd}>
      <DayHead ymd={ymd} trips={dayTrips} />
      {error ? (
        <div className="px-4 py-2">
          <Problem error={error} />
        </div>
      ) : null}
      {loading ? (
        <Skeletons n={2} className={ROW_SKELETON} />
      ) : legs.length ? (
        <DayLegs
          legs={legs}
          people={people}
          trip={trip}
          onTrip={onTrip}
          event={event}
          onEvent={(id) => {
            const picked = tasks.find((e) => e.id === id);
            if (picked) onEvent(picked);
          }}
        />
      ) : flat.length ? (
        <ol>{flat}</ol>
      ) : null}
    </section>
  );
}

export function TripsTable({
  unit,
  when,
  trip,
  onTrip,
}: {
  unit: Unit;
  when: When;
  trip: Trip | null;
  onTrip: (trip: Trip | null) => void;
}) {
  const { data, error } = useQuery<Trips>(
    `/vehicles/${unit.id}/trips?from=${when.period.from}&to=${when.period.to}`,
  );
  const trips = data?.trips ?? [];
  const { shown, chosen, choose } = useShownColumns(
    'fs.trips.columns',
    TRIP_COLUMNS,
    TRIP_DEFAULTS,
  );

  return (
    <>
      <DayBar when={when} unit={unit} metric="trips" onChange={() => onTrip(null)} />
      {error ? (
        <div className="px-4 py-2">
          <Problem error={error} />
        </div>
      ) : null}
      <DataTable
        dense
        rows={trips}
        chooser={<ColumnPicker columns={TRIP_COLUMNS} chosen={chosen} onChoose={choose} />}
        loading={!data && !error}
        columns={shown}
        active={trip?.id ?? null}
        onRowClick={(t) => onTrip(t.id === trip?.id ? null : t)}
        empty={error ? undefined : <EmptyState title={m.monitoring_empty_no_trips_period()} />}
      />
    </>
  );
}

const TRIP_DEFAULTS = ['end', 'distance', 'from', 'to'];
const TRIP_COLUMNS: Column<Trip>[] = [
  {
    key: 'start',
    header: m.common_term_start(),
    fixed: true,
    className: 'font-medium',
    cell: (t) => stamp(t.begin),
  },
  { key: 'end', header: m.common_term_end(), cell: (t) => stamp(t.end) },
  {
    key: 'duration',
    header: m.common_term_duration(),
    align: 'right',
    cell: (t) => span(Date.parse(t.end) - Date.parse(t.begin)),
  },
  {
    key: 'distance',
    header: m.common_term_distance(),
    align: 'right',
    cell: (t) => dist(t.distanceKm),
  },
  {
    key: 'max',
    header: m.common_term_max_speed(),
    align: 'right',
    cell: (t) => speed(t.maxSpeedKmh),
  },
  {
    key: 'avg',
    header: m.common_term_average_speed(),
    align: 'right',
    cell: (t) => speed(t.avgSpeedKmh),
  },
  { key: 'idle', header: m.common_term_idle(), align: 'right', cell: (t) => span(t.idleMs) },
  {
    key: 'from',
    header: m.common_term_from(),
    className: 'max-w-48 truncate text-muted-foreground',
    cell: (t) => t.startAddress ?? '—',
  },
  {
    key: 'to',
    header: m.common_term_to(),
    className: 'max-w-48 truncate text-muted-foreground',
    cell: (t) => t.endAddress ?? '—',
  },
];
