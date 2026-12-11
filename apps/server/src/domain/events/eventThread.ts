// One card's thread and the writes a person makes on it: the review, its moves told in the thread,
// and comments.
import { and, asc, eq } from 'drizzle-orm';
import { columns, db } from '../../db/client.js';
import type { Row } from '../../db/schema/shared.js';
import { event, eventComment, user } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { Actor, EventReview } from '../core/index.js';
import { tripContext } from '../ingest/index.js';
import { mediaOfEvent } from '../media/index.js';
import { card, type EventCard, findCard } from './events.js';

// Each move goes into the thread, so everyone sees who did what and when.
async function movesOf(
  patch: Partial<typeof event.$inferInsert>,
  before: Row<typeof event> | undefined,
): Promise<{ kind: 'status' | 'assignee' | 'outcome'; body: string }[]> {
  const moves: { kind: 'status' | 'assignee' | 'outcome'; body: string }[] = [];
  if (patch.reviewStatus !== undefined && patch.reviewStatus !== before?.reviewStatus)
    moves.push({ kind: 'status', body: patch.reviewStatus });
  if (patch.assigneeId !== undefined && patch.assigneeId !== before?.assigneeId) {
    const named = patch.assigneeId
      ? (await db.select({ name: user.name }).from(user).where(eq(user.id, patch.assigneeId)))[0]
      : undefined;
    moves.push({ kind: 'assignee', body: named?.name ?? '' });
  }
  if (patch.outcome !== undefined && patch.outcome !== before?.outcome)
    moves.push({ kind: 'outcome', body: patch.outcome ?? '' });
  return moves;
}

/// One review patch, or a refusal the route turns into the 400 it has always answered.
export function reviewEvent(
  id: string,
  input: EventReview,
  actor: Actor,
): Promise<EventCard | { error: string } | null> {
  return db.transaction(() => reviewLocked(id, input, actor));
}

/// The card is locked from the read of its old state to the last thread line, so the moves told in
/// the thread are the ones this call made and a failure on the way leaves nothing behind.
async function reviewLocked(
  id: string,
  input: EventReview,
  actor: Actor,
): Promise<EventCard | { error: string } | null> {
  const patch: Partial<typeof event.$inferInsert> = {};
  const before = (
    await db.select(columns(event)).from(event).where(eq(event.id, id)).for('update')
  )[0];

  if (input.status !== undefined) {
    patch.reviewStatus = input.status;
    /// `new` is the card nobody has picked up yet, so moving one back there drops the timestamp.
    patch.reviewAt = input.status === 'new' ? null : new Date();
  }

  if (input.assigneeId !== undefined) {
    if (input.assigneeId !== null) {
      /// The schema leaves this field permissive, so the lookup takes the value exactly as it
      /// arrived; a non-string simply finds no user.
      const known = (
        await db
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, input.assigneeId as string))
      )[0];
      if (!known) return { error: 'no such user' };
    }
    patch.assigneeId = input.assigneeId as string | null;
  }

  /// Only what the call carries: the console sends one key at a time, so an absent key must not
  /// wipe a note or an owner someone already set.
  if (input.outcome !== undefined) patch.outcome = (input.outcome as string | null) || null;

  if (Object.keys(patch).length === 0) return { error: 'nothing to change' };

  const updated = (
    await db
      .update(event)
      .set(patch)
      .where(and(eq(event.id, id), eq(event.onBoard, true)))
      .returning({ id: event.id })
  )[0]!;
  if (!updated) return null;

  for (const move of await movesOf(patch, before))
    await insertComment(id, actor, move.body, move.kind);

  const found = await findCard(updated.id);
  if (!found) return null;
  return await card(found);
}

async function threadOf(eventId: string) {
  return await db
    .select(columns(eventComment))
    .from(eventComment)
    .where(eq(eventComment.eventId, eventId))
    .orderBy(asc(eventComment.at), asc(eventComment.id));
}

async function onBoard(id: string): Promise<boolean> {
  return !!(
    await db
      .select({ id: event.id })
      .from(event)
      .where(and(eq(event.id, id), eq(event.onBoard, true)))
  )[0];
}

/** One card with its clips, its thread and its trip; `null` when it is not on the board. */
export async function eventDetail(id: string) {
  const row = await findCard(id);
  if (!row) return null;
  return {
    ...(await card(row)),
    media: await mediaOfEvent(row.event.id, row.vehicleName),
    thread: await threadOf(row.event.id),
    ...(await tripContext(row.event)),
  };
}

/** `null` when the event is not on the board. */
export async function commentsOf(id: string) {
  return (await onBoard(id)) ? await threadOf(id) : null;
}

/** `null` when the event is not on the board. */
export async function addComment(id: string, author: Actor, text: string) {
  if (!(await onBoard(id))) return null;
  return await insertComment(id, author, text);
}

/// The author is copied, not joined: the thread has to stay readable after the account is gone.
async function insertComment(
  eventId: string,
  author: Actor,
  body: string,
  kind: 'comment' | 'status' | 'assignee' | 'outcome' = 'comment',
) {
  return (
    await db
      .insert(eventComment)
      .values({
        id: newId(),
        eventId,
        authorId: author.id ?? '',
        authorName: author.name,
        body,
        kind,
      })
      .returning(columns(eventComment))
  )[0]!;
}
