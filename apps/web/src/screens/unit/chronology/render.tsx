// The chronology as a list: the beats of every trip, stop and task, under day headings when the
// list covers more than one day.

import type { People, Trip } from '@/api';
import { Beat, eventLine, PURPOSE } from '@/components/domain/modules/feed.js';
import { DayHead } from '@/components/domain/modules/parts.js';
import { Gauge, Road, Watch } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { CARD_META, eventName } from '@/domain/meta';
import { day, dist, span, speed } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { Leg } from './list';

// A row's figures, each a small icon and its value, as a trip and a parking both give them.
const FIGURES =
  'tabular-nums flex flex-wrap items-center gap-x-1.5 [&>span]:inline-flex [&>span]:items-center [&>span]:gap-0.5 [&_svg]:size-3';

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
  /** The stop open beside the list, by its stable key. */
  stop?: string | null;
  onStop?: (key: string) => void;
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
        <li
          key={leg.kind === 'trip' ? leg.trip.id : `stop-${leg.key}`}
          className="border-b border-border/60 last:border-b-0"
        >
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
      title={eventName(e.type, e.detail)}
      line={eventLine(e, people)}
      aside={<Badge tone={CARD_META[e.reviewStatus].tone}>{CARD_META[e.reviewStatus].label}</Badge>}
    />
  ));
  if (leg.kind === 'stop') {
    return (
      <>
        {events}
        <Beat
          at={leg.at}
          dot="stop"
          rail={events.length ? 'close' : undefined}
          active={stop === leg.key}
          onClick={onStop ? () => onStop(leg.key) : undefined}
          // As a trip reads: where, then for how long, the blue P saying what it is.
          title={leg.place ?? m.common_badge_parked()}
          line={leg.until ? null : m.common_badge_parked()}
          aside={
            leg.fromKnown && leg.until ? (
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
  }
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
