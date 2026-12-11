// The span down one list, newest first: each trip and each stop between them as a block, newest
// first inside too, with the tasks that happened during it on the rail between its ends.

import type { EventRow, People, Trip } from '@/api';
import { Beat, eventLine, PURPOSE } from '@/components/domain/modules/feed.js';
import { DayHead } from '@/components/domain/modules/parts.js';
import { Gauge, Road, Watch } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { CARD_META, eventName } from '@/domain/meta';
import { day, dist, span, speed } from '@/format';
import { m } from '@/paraglide/messages.js';

type Event = EventRow['event'];

export type Leg =
  | { kind: 'trip'; at: string; trip: Trip; events: Event[] }
  | { kind: 'stop'; at: string; until: string | null; place: string | null; events: Event[] };

// A row's figures, each a small icon and its value, as a trip and a parking both give them.
const FIGURES =
  'tabular-nums flex flex-wrap items-center gap-x-1.5 [&>span]:inline-flex [&>span]:items-center [&>span]:gap-0.5 [&_svg]:size-3';

export type LegKind = 'trip' | 'stop' | 'task';

export const KINDS: { value: LegKind; label: string }[] = [
  { value: 'trip', label: m.common_term_trips() },
  { value: 'stop', label: m.unit_term_parking() },
  { value: 'task', label: m.common_term_tasks() },
];

/** The legs of the kinds asked for. A hidden trip or stop still shows when a task shown is in it. */
export function onlyKinds(legs: Leg[], kinds: LegKind[]): Leg[] {
  const tasks = kinds.includes('task');
  return legs
    .map((leg) => (tasks ? leg : { ...leg, events: [] }))
    .filter((leg) => kinds.includes(leg.kind) || leg.events.length > 0);
}

/** What the find bar narrows to; each one is a URL param, null when unset. */
export type Narrow = { kind: LegKind | null; type: string | null; who: string | null; q: string };

/**
 * The legs a narrowing keeps. A task type or person keeps only the legs holding such a task; text
 * keeps a leg whose own place matches with all its tasks, or else only its tasks that match.
 */
export function narrowLegs(legs: Leg[], n: Narrow, people: People | null): Leg[] {
  const needle = n.q.trim().toLowerCase();
  const has = (...parts: (string | null | undefined)[]) =>
    parts.some((part) => part?.toLowerCase().includes(needle));
  const name = (id: string | null) => people?.users.find((u) => u.id === id)?.name;
  const tasked = Boolean(n.type || n.who);
  const kept = legs.flatMap((leg) => {
    const own =
      !needle ||
      (leg.kind === 'trip'
        ? has(leg.trip.startAddress, leg.trip.endAddress, leg.trip.note)
        : has(leg.place));
    const events = leg.events.filter(
      (e) =>
        (!n.type || e.type === n.type) &&
        (!n.who || e.assigneeId === n.who) &&
        (own || has(e.address, eventName(e.type), name(e.assigneeId))),
    );
    return (tasked || !own) && !events.length ? [] : [{ ...leg, events }];
  });
  return onlyKinds(kept, n.kind ? [n.kind] : KINDS.map((k) => k.value));
}

/** Splits the day into trips and the stops around them, each holding the events inside it. */
export function legsOf(trips: Trip[], given: Event[]): Leg[] {
  const byTime = [...trips].sort((a, b) => a.begin.localeCompare(b.begin));
  // The API answers newest first; every leg reads oldest first, and a stop opens on its first event.
  const events = [...given].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const inside = (from: string | null, to: string | null) =>
    events.filter((e) => (!from || e.occurredAt >= from) && (!to || e.occurredAt < to));
  const legs: Leg[] = [];
  byTime.forEach((trip, i) => {
    const before = byTime[i - 1];
    const stop = inside(before?.end ?? null, trip.begin);
    // The stops between two trips always show; the day's first only when something happened in it.
    // Trips that overlap (bad data) have no stop between them, so no stop is parked for minus minutes.
    if (before ? before.end <= trip.begin : stop.length)
      legs.push({
        kind: 'stop',
        at: before?.end ?? stop[0]?.occurredAt ?? trip.begin,
        until: before ? trip.begin : null,
        place: trip.startAddress,
        events: stop,
      });
    const next = byTime[i + 1];
    const until = next && next.begin < trip.end ? next.begin : trip.end;
    legs.push({ kind: 'trip', at: trip.begin, trip, events: inside(trip.begin, until) });
  });
  const last = byTime.at(-1);
  const after = inside(last?.end ?? null, null);
  if (after.length)
    legs.push({
      kind: 'stop',
      at: last?.end ?? after[0]?.occurredAt ?? '',
      until: null,
      place: last?.endAddress ?? null,
      events: after,
    });
  return legs.reverse();
}

export function DayLegs({
  legs,
  people,
  trip,
  onTrip,
  event,
  onEvent,
  stop,
  onStop,
}: {
  legs: Leg[];
  people: People | null;
  trip: Trip | null;
  onTrip: (trip: Trip | null) => void;
  event: string | null;
  onEvent: (id: string) => void;
  /** The stop open beside the list, by when it began. */
  stop?: string | null;
  onStop?: (at: string) => void;
}) {
  const dayOf = (leg?: Leg) => (leg ? day(new Date(leg.at)) : '');
  const multiDay = new Set(legs.map((leg) => dayOf(leg))).size > 1;
  return (
    <ol>
      {legs.flatMap((leg, i) => [
        // Over more than one day each day starts with its own sums, since a row shows only its clock.
        multiDay && (i === 0 || dayOf(legs[i - 1]) !== dayOf(leg)) ? (
          <li key={`day-${leg.at}`} className="sticky top-0 z-10">
            <DayHead
              ymd={dayOf(leg)}
              trips={legs.flatMap((l) =>
                l.kind === 'trip' && dayOf(l) === dayOf(leg) ? [l.trip] : [],
              )}
            />
          </li>
        ) : null,
        <li key={leg.kind === 'trip' ? leg.trip.id : `stop-${leg.at}`} className="even:bg-stripe">
          <ol>
            <LegRows
              leg={leg}
              people={people}
              trip={trip}
              onTrip={onTrip}
              event={event}
              onEvent={onEvent}
              stop={stop}
              onStop={onStop}
            />
          </ol>
        </li>,
      ])}
    </ol>
  );
}

/**
 * One trip or stop as a block, newest on top like the list around it: a trip's stop, what happened
 * on the way and where it began; a stop's events and, at the bottom, when it parked.
 */
function LegRows({
  leg,
  people,
  trip,
  onTrip,
  event,
  onEvent,
  stop,
  onStop,
}: Omit<Parameters<typeof DayLegs>[0], 'legs'> & { leg: Leg }) {
  const events = [...leg.events].reverse().map((e, i) => (
    <Beat
      key={e.id}
      nested
      // A stop has no row above its events, so its rail starts at the newest one.
      rail={leg.kind === 'stop' && i === 0 ? 'head' : 'through'}
      at={e.occurredAt}
      dot="event"
      active={e.id === event}
      onClick={() => onEvent(e.id)}
      title={eventName(e.type)}
      line={eventLine(e, people)}
      aside={<Badge tone={CARD_META[e.reviewStatus].tone}>{CARD_META[e.reviewStatus].label}</Badge>}
    />
  ));
  if (leg.kind === 'stop')
    return (
      <>
        {events}
        <Beat
          at={leg.at}
          dot="stop"
          rail={events.length ? 'close' : undefined}
          active={stop === leg.at}
          onClick={onStop ? () => onStop(leg.at) : undefined}
          // As a trip reads: where, then for how long, the blue P saying what it is.
          title={leg.place ?? m.common_badge_parked()}
          line={leg.until ? null : m.common_badge_parked()}
          aside={
            leg.until ? (
              <span className={FIGURES}>
                <span title={m.common_badge_parked()}>
                  <Watch />
                  {span(Date.parse(leg.until) - Date.parse(leg.at))}
                </span>
              </span>
            ) : null
          }
        />
      </>
    );
  // The picked trip carries what was just saved on it before the list is asked again.
  const shown = leg.trip.id === trip?.id ? trip : leg.trip;
  const active = leg.trip.id === trip?.id;
  const open = () => onTrip(active ? null : shown);
  return (
    <>
      <Beat
        at={shown.end}
        dot="arrived"
        rail="open"
        active={active}
        onClick={open}
        title={shown.endAddress ?? m.unit_text_stop()}
        line={shown.purpose ? PURPOSE[shown.purpose] : null}
        aside={
          <span className={FIGURES}>
            <span title={m.common_term_distance()}>
              <Road />
              {dist(shown.distanceKm)}
            </span>
            <span title={m.monitoring_tip_driving()}>
              <Watch />
              {span(Date.parse(shown.end) - Date.parse(shown.begin))}
            </span>
            <span title={m.common_term_top_speed()}>
              <Gauge />
              {speed(shown.maxSpeedKmh)}
            </span>
          </span>
        }
      />
      {events}
      <Beat
        at={shown.begin}
        dot="departed"
        rail="close"
        active={active}
        onClick={open}
        title={shown.startAddress ?? m.common_term_start()}
      />
    </>
  );
}
