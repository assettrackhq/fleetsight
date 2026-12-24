// A trip or a stop of the chronology in the pane every picked item opens in. A trip is Monitoring's
// trip card; a stop, which Monitoring has no card for, gives where it stood, how long, and its tasks.

import { useMemo } from 'react';
import type { Me, People, Track, TrackPoint, Trip, Unit } from '@/api';
import { useEventClock } from '@/components/domain/event';
import { TrackMap } from '@/components/domain/maps';
import { Beat, eventLine } from '@/components/domain/modules/feed.js';
import { Badge } from '@/components/ui/badge';
import { Fact } from '@/components/ui/card';
import { Problem } from '@/components/ui/notice';
import { Panel, PaneSection } from '@/components/ui/panel';
import { CARD_META, eventName } from '@/domain/meta';
import { MINUTE_MS } from '@/domain/time';
import { span, stamp } from '@/format';
import { m } from '@/paraglide/messages.js';
import { TripPane } from '../../monitoring/TripPane';
import { useQuery } from '../load';
import type { Leg } from './list';
import type { Opened } from './open';

const NO_POINTS: TrackPoint[] = [];
/// How much track around a stop's start is enough to place where it stood.
const STOP_PAD_MS = 5 * MINUTE_MS;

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
        {[...leg.events].reverse().map((e) => (
          <Beat
            key={e.id}
            at={e.occurredAt}
            dot="event"
            onClick={() => onOpen({ kind: 'task', id: e.id })}
            title={eventName(e.type, e.detail)}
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
  onSaved,
  onOpen,
  onClose,
}: {
  unit: Unit;
  me: Me;
  trip: Trip;
  onSaved: () => void;
  onOpen: (item: Opened) => void;
  onClose: () => void;
}) {
  const clock = useEventClock();
  const { data } = useQuery<Track>(
    `/vehicles/${unit.id}/track?from=${encodeURIComponent(trip.begin)}&to=${encodeURIComponent(trip.end)}`,
  );
  return (
    <TripPane
      unit={unit}
      me={me}
      trip={trip}
      track={data?.points ?? NO_POINTS}
      clock={clock}
      onSaved={onSaved}
      onEvent={(id) => onOpen({ kind: 'task', id })}
      onClose={onClose}
    />
  );
}

export function StopPane({
  unitId,
  leg,
  people,
  onOpen,
  onClose,
}: {
  unitId: string;
  leg: StopLeg;
  people: People | null;
  onOpen: (item: Opened) => void;
  onClose: () => void;
}) {
  const start = Date.parse(leg.at);
  const until = leg.until ? Date.parse(leg.until) : null;
  const fromMs = start - STOP_PAD_MS;
  const toMs = Math.max(start + 1, Math.min(until ?? start + STOP_PAD_MS, start + STOP_PAD_MS));
  const { data, error } = useQuery<Track>(
    `/vehicles/${unitId}/track?from=${encodeURIComponent(new Date(fromMs).toISOString())}&to=${encodeURIComponent(new Date(toMs).toISOString())}`,
  );
  const points = data?.points ?? NO_POINTS;
  // Where it stood: the last position at or before the stop began, else one inside the stop while
  // its window is open; never a point from after the stop it has no evidence for.
  const place = useMemo(() => {
    const end = until ?? (leg.ongoing ? Infinity : start);
    return (
      [...points].reverse().find((p) => Date.parse(p.at) <= start) ??
      points.find((p) => {
        const at = Date.parse(p.at);
        return at >= start && at <= end;
      }) ??
      null
    );
  }, [points, start, until, leg.ongoing]);
  const marks = useMemo(
    () =>
      place
        ? [{ lat: place.position.latitude, lon: place.position.longitude, tone: 'accent' as const }]
        : [],
    [place],
  );
  const lasted = leg.fromKnown && until !== null ? until - start : null;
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
      <Problem error={error} />
      {place ? (
        <div className="h-52 border-b border-border">
          <TrackMap points={NO_POINTS} marks={marks} />
        </div>
      ) : null}
      <dl className="text-body">
        <Fact
          label={m.common_term_from()}
          value={leg.fromKnown ? stamp(leg.at) : m.unit_text_before({ time: stamp(leg.at) })}
        />
        <Fact
          label={m.unit_term_until()}
          value={leg.until ? stamp(leg.until) : leg.ongoing ? m.unit_text_still_there() : '—'}
        />
        {lasted !== null ? <Fact label={m.common_term_duration()} value={span(lasted)} /> : null}
        <Fact label={m.unit_term_place()} value={leg.place ?? '—'} />
      </dl>
      <Tasks leg={leg} people={people} onOpen={onOpen} />
    </Panel>
  );
}
