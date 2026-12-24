// The span down one list, newest first: each trip and each stop between them as a block, newest
// first inside too, with the tasks that happened during it on the rail between its ends.

import type { EventRow, People, Trip } from '@/api';
import { eventName } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';

export type Event = EventRow['event'];

type TripLeg = { kind: 'trip'; at: string; trip: Trip; events: Event[] };

type StopLeg = {
  kind: 'stop';
  /** The start when known, else the earliest moment this span saw the unit parked. */
  at: string;
  /** False when only events show it was already parked before `at`. */
  fromKnown: boolean;
  until: string | null;
  /** True only while the stop is still open now. */
  ongoing: boolean;
  /** Stable identity across polls and recalculation, for `open=stop:` and row keys. */
  key: string;
  place: string | null;
  events: Event[];
};

export type Leg = TripLeg | StopLeg;

export type Span = { from: string; to: string };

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
        (own || has(e.address, eventName(e.type, e.detail), name(e.assigneeId))),
    );
    return (tasked || !own) && !events.length ? [] : [{ ...leg, events }];
  });
  return onlyKinds(kept, n.kind ? [n.kind] : KINDS.map((k) => k.value));
}

/** Splits the day into trips and the stops around them, each holding the events inside it. */
export function legsOf(trips: Trip[], given: Event[], bounds?: Span): Leg[] {
  const byTime = [...trips].sort((a, b) => a.begin.localeCompare(b.begin));
  // The API answers newest first; every leg reads oldest first, and a stop opens on its first event.
  const events = [...given].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const inside = (from: string | null, to: string | null) =>
    events.filter((e) => (!from || e.occurredAt >= from) && (!to || e.occurredAt < to));
  // Overlapping trips (bad data) still cover every event; a moment in two is the later trip's.
  const owner = (e: Event) => {
    let found: Trip | null = null;
    for (const trip of byTime) {
      if (trip.begin > e.occurredAt) break;
      if (e.occurredAt < trip.end) found = trip;
    }
    return found;
  };
  const own = new Map<Trip, Event[]>();
  for (const e of events) {
    const trip = owner(e);
    if (!trip) continue;
    const list = own.get(trip);
    if (list) list.push(e);
    else own.set(trip, [e]);
  }

  const stopLeg = (
    at: string,
    fromKnown: boolean,
    until: string | null,
    ongoing: boolean,
    key: string,
    place: string | null,
    ownEvents: Event[],
  ): StopLeg => ({ kind: 'stop', at, fromKnown, until, ongoing, key, place, events: ownEvents });

  const legs: Leg[] = [];
  let maxEnd: string | null = null;
  let maxTrip: Trip | null = null;
  for (const trip of byTime) {
    if (maxEnd === null) {
      const stop = inside(null, trip.begin);
      if (stop.length)
        legs.push(
          stopLeg(stop[0]!.occurredAt, false, trip.begin, false, 'first', trip.startAddress, stop),
        );
    } else if (maxEnd <= trip.begin) {
      const stop = inside(maxEnd, trip.begin);
      const before = maxTrip!;
      legs.push(
        stopLeg(
          maxEnd,
          true,
          trip.begin,
          false,
          // Named by the trip before it, as it was while still open after that trip.
          `after:${before.begin}`,
          before.endAddress,
          stop,
        ),
      );
    }
    legs.push({ kind: 'trip', at: trip.begin, trip, events: own.get(trip) ?? [] });
    if (maxEnd === null || trip.end > maxEnd) {
      maxEnd = trip.end;
      maxTrip = trip;
    }
  }

  const now = Date.now();
  const live =
    bounds !== undefined && Date.parse(bounds.from) <= now && now <= Date.parse(bounds.to);
  const trailing = (
    at: string,
    fromKnown: boolean,
    key: string,
    place: string | null,
    ownEvents: Event[],
  ) => stopLeg(at, fromKnown, null, live, key, place, ownEvents);
  if (maxEnd !== null && maxTrip !== null) {
    const after = inside(maxEnd, null);
    if (after.length)
      legs.push(trailing(maxEnd, true, `after:${maxTrip.begin}`, maxTrip.endAddress, after));
  } else {
    const all = inside(null, null);
    if (all.length) legs.push(trailing(all[0]!.occurredAt, false, 'first', null, all));
  }
  return legs.reverse();
}

export { DayLegs } from './render';
