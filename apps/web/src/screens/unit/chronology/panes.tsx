// A trip or a stop of the chronology in the pane every picked item opens in. A trip is Monitoring's
// trip card; a stop, which Monitoring has no card for, gives where it stood, how long, and its tasks.

import { useMemo } from 'react';
import type { Me, People, TrackPoint, Trip, Unit } from '@/api';
import { useEventClock } from '@/components/domain/event';
import { TrackMap } from '@/components/domain/maps';
import { Beat, eventLine } from '@/components/domain/modules/feed.js';
import { Badge } from '@/components/ui/badge';
import { Fact } from '@/components/ui/card';
import { Panel, PaneSection } from '@/components/ui/panel';
import { CARD_META, eventName } from '@/domain/meta';
import { span, stamp } from '@/format';
import { m } from '@/paraglide/messages.js';
import { TripPane } from '../../monitoring/TripPane';
import type { Leg } from './list';
import type { Opened } from './open';

const NO_POINTS: TrackPoint[] = [];

type StopLeg = Extract<Leg, { kind: 'stop' }>;

function Tasks({
  leg,
  people,
  onOpen,
}: {
  leg: Leg;
  people: People | null;
  onOpen: (item: Opened) => void;
}) {
  if (leg.events.length === 0) return null;
  return (
    <PaneSection title={m.common_term_tasks()} count={leg.events.length}>
      <ol>
        {leg.events.map((e) => (
          <Beat
            key={e.id}
            at={e.occurredAt}
            dot="event"
            onClick={() => onOpen({ kind: 'task', id: e.id })}
            title={eventName(e.type)}
            line={eventLine(e, people)}
            aside={
              <Badge tone={CARD_META[e.reviewStatus].tone}>{CARD_META[e.reviewStatus].label}</Badge>
            }
          />
        ))}
      </ol>
    </PaneSection>
  );
}

/**
 * A trip as Monitoring's card shows it. Its clock is its own: the chronology's map, when beside
 * it, runs its own player, so the card plays the trip on a map of its own.
 */
export function TripCard({
  unit,
  me,
  trip,
  points,
  onSaved,
  onOpen,
  onClose,
}: {
  unit: Unit;
  me: Me;
  trip: Trip;
  points: TrackPoint[];
  onSaved: () => void;
  onOpen: (item: Opened) => void;
  onClose: () => void;
}) {
  const clock = useEventClock();
  const track = useMemo(() => {
    const a = Date.parse(trip.begin);
    const b = Date.parse(trip.end);
    return points.filter((p) => Date.parse(p.at) >= a && Date.parse(p.at) <= b);
  }, [points, trip]);
  return (
    <TripPane
      unit={unit}
      me={me}
      trip={trip}
      track={track}
      clock={clock}
      onSaved={onSaved}
      onEvent={(id) => onOpen({ kind: 'task', id })}
      onClose={onClose}
    />
  );
}

export function StopPane({
  leg,
  points,
  people,
  onOpen,
  onClose,
}: {
  leg: StopLeg;
  points: TrackPoint[];
  people: People | null;
  onOpen: (item: Opened) => void;
  onClose: () => void;
}) {
  // Where it stood: the last position at or before the stop began, else the first after it.
  const place = useMemo(
    () =>
      [...points].reverse().find((p) => Date.parse(p.at) <= Date.parse(leg.at)) ??
      points[0] ??
      null,
    [points, leg.at],
  );
  const marks = useMemo(
    () =>
      place
        ? [{ lat: place.position.latitude, lon: place.position.longitude, tone: 'accent' as const }]
        : [],
    [place],
  );
  const lasted = leg.until ? Date.parse(leg.until) - Date.parse(leg.at) : null;
  return (
    <Panel
      title={
        lasted === null
          ? m.common_badge_parked()
          : m.unit_text_parked_for({ duration: span(lasted) })
      }
      onClose={onClose}
      foldable={false}
    >
      {place ? (
        <div className="h-52 border-b border-border">
          <TrackMap points={NO_POINTS} marks={marks} />
        </div>
      ) : null}
      <dl className="text-body">
        <Fact label={m.common_term_from()} value={stamp(leg.at)} />
        <Fact
          label={m.unit_term_until()}
          value={leg.until ? stamp(leg.until) : m.unit_text_still_there()}
        />
        {lasted !== null ? <Fact label={m.common_term_duration()} value={span(lasted)} /> : null}
        <Fact label={m.unit_term_place()} value={leg.place ?? '—'} />
      </dl>
      <Tasks leg={leg} people={people} onOpen={onOpen} />
    </Panel>
  );
}
