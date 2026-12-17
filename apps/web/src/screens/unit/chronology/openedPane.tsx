import type { ReactNode } from 'react';
import type { Me, People, Trip, Unit } from '@/api';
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

/** Whether the span still holds what is open. A task is read by its id, so it always stands. */
export function openedInSpan(opened: Opened, trips: Trip[], legs: Leg[]): boolean {
  if (opened.kind === 'task') return true;
  if (opened.kind === 'trip') return trips.some((trip) => trip.begin === opened.id);
  return legs.some((leg) => leg.kind === 'stop' && leg.key === opened.at);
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
        if (leg) show({ kind: 'trip', id: leg.trip.begin });
      }}
    />
  );
}

function tripPane(key: string, { raw, unit, trips, me, show, onSaved }: Context) {
  const trip = trips.find((t) => t.begin === key);
  if (!trip) return null;
  return (
    <TripCard
      key={raw}
      unit={unit}
      me={me}
      trip={trip}
      onSaved={onSaved}
      onOpen={show}
      onClose={() => show(null)}
    />
  );
}

function stopPane(key: string, { raw, unit, legs, people, show }: Context) {
  const leg = legs.find((l): l is Of<'stop'> => l.kind === 'stop' && l.key === key);
  if (!leg) return null;
  return (
    <StopPane
      key={raw}
      unitId={unit.id}
      leg={leg}
      people={people}
      onOpen={show}
      onClose={() => show(null)}
    />
  );
}
