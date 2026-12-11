import type { ReactNode } from 'react';
import type { Me, People, TrackPoint, Trip, Unit } from '@/api';
import { EventPane } from '../../monitoring/EventPane';
import type { Leg } from './list';
import type { Opened } from './open';
import { StopPane, TripCard } from './panes';
import type { Show } from './show';

type Context = {
  /** The raw `open=` value; a new one remounts the pane. */
  raw: string | null;
  unit: Unit;
  trips: Trip[];
  legs: Leg[];
  points: TrackPoint[];
  people: People | null;
  me: Me;
  show: Show;
  /** A note or purpose was saved, so the trip list reads it again. */
  onSaved: () => void;
};

type Of<K extends Leg['kind']> = Extract<Leg, { kind: K }>;

/** The pane beside the view for whatever `open=` names; null when it names nothing the span holds. */
export function openedPane(opened: Opened | null, c: Context): ReactNode {
  if (!opened) return null;
  if (opened.kind === 'task') return taskPane(opened.id, c);
  if (opened.kind === 'trip') return tripPane(opened.id, c);
  return stopPane(opened.at, c);
}

function taskPane(id: string, { raw, legs, me, show }: Context) {
  return (
    <EventPane
      key={raw}
      id={id}
      me={me}
      onClose={() => show(null)}
      onTrip={(ref) => {
        const leg = legs.find(
          (l): l is Of<'trip'> => l.kind === 'trip' && l.trip.begin === ref.begin,
        );
        if (leg) show({ kind: 'trip', id: leg.trip.id });
      }}
    />
  );
}

function tripPane(id: string, { raw, unit, trips, points, me, show, onSaved }: Context) {
  const trip = trips.find((t) => t.id === id);
  if (!trip) return null;
  return (
    <TripCard
      key={raw}
      unit={unit}
      me={me}
      trip={trip}
      points={points}
      onSaved={onSaved}
      onOpen={show}
      onClose={() => show(null)}
    />
  );
}

function stopPane(at: string, { raw, legs, points, people, show }: Context) {
  const leg = legs.find((l): l is Of<'stop'> => l.kind === 'stop' && l.at === at);
  if (!leg) return null;
  return (
    <StopPane
      key={raw}
      leg={leg}
      points={points}
      people={people}
      onOpen={show}
      onClose={() => show(null)}
    />
  );
}
