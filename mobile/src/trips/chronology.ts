import type { Comment, RelatedEvent, Trip, TripThread } from '@/api/schema';

/** `begin`, not the recalculation-owned interval ID, is a trip's durable address. */
export const tripByBegin = (trips: Trip[], begin: string): Trip | null =>
  trips.find((trip) => trip.begin === begin) ?? null;

export type ChronologyEntry =
  | { key: string; kind: 'thread'; at: string; line: Comment }
  | { key: string; kind: 'event'; at: string; event: RelatedEvent };

/** One oldest-first story, rather than two lists that lose where a card sat among the notes. */
export const chronologyOf = (answer: TripThread): ChronologyEntry[] =>
  [
    ...answer.thread.map(
      (line): ChronologyEntry => ({
        key: `thread:${line.id}`,
        kind: 'thread',
        at: line.at,
        line,
      }),
    ),
    ...answer.events.map(
      (event): ChronologyEntry => ({
        key: `event:${event.id}`,
        kind: 'event',
        at: event.occurredAt,
        event,
      }),
    ),
  ].sort((one, other) => one.at.localeCompare(other.at) || one.key.localeCompare(other.key));
