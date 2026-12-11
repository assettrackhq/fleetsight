// A trip's purpose, thread and the cards on the way, named by unit and start as the server names it.
import type { Comment, EventRow, RelatedEvent, TripRef, Unit } from '@/api';
import { comments, events, me, users } from '../fixtures';
import { tripPurposes, tripsFor, tripThreadOf } from '../query';
import type { Body } from './index.js';

const AROUND_MS = 60_000;

export function tripAt(u: Unit, at: string): TripRef | null {
  const t = Date.parse(at);
  const trip = tripsFor(u, at.slice(0, 10)).find(
    (x) => t >= Date.parse(x.begin) && t <= Date.parse(x.end),
  );
  return trip ? { begin: trip.begin, end: trip.end, purpose: trip.purpose } : null;
}

/** The cards of the unit between two moments, but the one asking, oldest first, as a list row names them. */
export function eventsBetween(
  unitId: string,
  from: number,
  to: number,
  but?: string,
): RelatedEvent[] {
  return events
    .filter((r) => r.event.vehicleId === unitId && r.event.id !== but)
    .filter((r) => {
      const t = Date.parse(r.event.occurredAt);
      return t >= from && t <= to;
    })
    .sort((a, b) => a.event.occurredAt.localeCompare(b.event.occurredAt))
    .map(({ event: e }) => ({
      id: e.id,
      type: e.type,
      occurredAt: e.occurredAt,
      reviewStatus: e.reviewStatus,
      assigneeId: e.assigneeId,
      assigneeName: users.find((x) => x.id === e.assigneeId)?.name ?? null,
    }));
}

/** An event's trip and the other cards in it, or the cards a minute either side when parked. */
export function eventContext(u: Unit | undefined, row: EventRow) {
  const trip = u ? tripAt(u, row.event.occurredAt) : null;
  const t = Date.parse(row.event.occurredAt);
  const [from, to] = trip
    ? [Date.parse(trip.begin), Date.parse(trip.end)]
    : [t - AROUND_MS, t + AROUND_MS];
  return { trip, related: eventsBetween(row.event.vehicleId ?? '', from, to, row.event.id) };
}

export function handleTrip(
  u: Unit,
  method: string,
  what: string | undefined,
  query: URLSearchParams,
  body: Body,
) {
  const begin = String(body.begin ?? query.get('begin') ?? '');
  const thread = tripThreadOf(u.id, begin);
  const line = (kind: Comment['kind'], text: string): Comment => {
    const made: Comment = {
      id: `t${comments.length + thread.length + 1}`,
      eventId: null,
      authorId: me.id,
      authorName: me.name,
      kind,
      body: text,
      at: new Date().toISOString(),
    };
    thread.push(made);
    return made;
  };
  if (what === 'purpose' && method === 'POST') {
    const purpose = (body.purpose ?? null) as TripRef['purpose'];
    if (tripAt(u, begin)?.purpose !== purpose) line('purpose', purpose ?? '');
    tripPurposes.set(`${u.id}|${begin}`, purpose);
    return { purpose };
  }
  if (what === 'comments' && method === 'POST')
    return line('comment', String(body.body ?? '').trim());
  if (what === 'thread') {
    const trip = tripAt(u, begin);
    if (!trip) return undefined;
    return {
      trip,
      thread,
      events: eventsBetween(u.id, Date.parse(trip.begin), Date.parse(trip.end)),
    };
  }
  return undefined;
}
