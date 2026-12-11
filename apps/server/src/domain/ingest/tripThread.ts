// A trip as a card sees it: the trip that holds a moment, the cards around it, and the trip's own
// thread of notes and purpose changes.
import { and, asc, desc, eq, gte, lte, ne } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import type { Row } from '../../db/schema/shared.js';
import { event, interval, tripComment, tripNote, user } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { Actor } from '../core/index.js';

type Span = { begin: Date; end: Date };

async function refOf(vehicleId: string, span: Span) {
  const note = (
    await db
      .select({ purpose: tripNote.purpose })
      .from(tripNote)
      .where(and(eq(tripNote.vehicleId, vehicleId), eq(tripNote.begin, span.begin)))
  )[0];
  return {
    begin: span.begin.toISOString(),
    end: span.end.toISOString(),
    purpose: note?.purpose ?? null,
  };
}

/** The unit's trip that began exactly at `begin`, or `undefined`. */
async function tripBeginning(vehicleId: string, begin: Date): Promise<Span | undefined> {
  return (
    await db
      .select({ begin: interval.begin, end: interval.end })
      .from(interval)
      .where(
        and(
          eq(interval.vehicleId, vehicleId),
          eq(interval.type, 'trip'),
          eq(interval.begin, begin),
        ),
      )
  )[0];
}

/** The cards of one unit in [from, to], oldest first, with whoever holds each; one query. */
export async function eventsBetween(vehicleId: string, from: Date, to: Date, except?: string) {
  return await db
    .select({
      id: event.id,
      type: event.type,
      occurredAt: event.occurredAt,
      reviewStatus: event.reviewStatus,
      assigneeId: event.assigneeId,
      assigneeName: user.name,
    })
    .from(event)
    .leftJoin(user, eq(user.id, event.assigneeId))
    .where(
      and(
        eq(event.vehicleId, vehicleId),
        eq(event.onBoard, true),
        gte(event.occurredAt, from),
        lte(event.occurredAt, to),
        except ? ne(event.id, except) : undefined,
      ),
    )
    .orderBy(asc(event.occurredAt), asc(event.id));
}

/**
 * The trip an event happened in and the other cards around it: those of the same trip, or those
 * within `relatedEitherSide` of it when the unit was parked.
 */
export async function tripContext(e: { id: string; vehicleId: string | null; occurredAt: Date }) {
  if (!e.vehicleId) return { trip: null, related: [] };
  const span = (
    await db
      .select({ begin: interval.begin, end: interval.end })
      .from(interval)
      .where(
        and(
          eq(interval.vehicleId, e.vehicleId),
          eq(interval.type, 'trip'),
          lte(interval.begin, e.occurredAt),
          gte(interval.end, e.occurredAt),
        ),
      )
      .orderBy(desc(interval.begin))
  )[0];
  const around = limits.trips.relatedEitherSide;
  const from = span?.begin ?? new Date(e.occurredAt.getTime() - around);
  const to = span?.end ?? new Date(e.occurredAt.getTime() + around);
  return {
    trip: span ? await refOf(e.vehicleId, span) : null,
    related: await eventsBetween(e.vehicleId, from, to, e.id),
  };
}

async function threadOf(vehicleId: string, begin: Date) {
  return (
    await db
      .select(columns(tripComment))
      .from(tripComment)
      .where(and(eq(tripComment.vehicleId, vehicleId), eq(tripComment.begin, begin)))
      .orderBy(asc(tripComment.at), asc(tripComment.id))
  ).map(line);
}

/// A trip's line in the shape an event's takes: the thread is one shape wherever it hangs.
function line(row: Row<typeof tripComment>) {
  const { vehicleId, begin, ...rest } = row;
  return { ...rest, eventId: null };
}

/** The trip that began at `begin`, its thread and its cards; `null` when there is no such trip. */
export async function tripThread(vehicleId: string, begin: Date) {
  const span = await tripBeginning(vehicleId, begin);
  if (!span) return null;
  return {
    trip: await refOf(vehicleId, span),
    thread: await threadOf(vehicleId, begin),
    events: await eventsBetween(vehicleId, span.begin, span.end),
  };
}

/** Writes one line into a trip's thread; `null` when the unit has no trip beginning then. */
export async function addTripLine(
  vehicleId: string,
  begin: Date,
  author: Actor,
  body: string,
  kind: 'comment' | 'purpose' = 'comment',
) {
  if (!(await tripBeginning(vehicleId, begin))) return null;
  return line(
    (
      await db
        .insert(tripComment)
        .values({
          id: newId(),
          vehicleId,
          begin,
          authorId: author.id ?? '',
          authorName: author.name,
          kind,
          body,
        })
        .returning(columns(tripComment))
    )[0]!,
  );
}
