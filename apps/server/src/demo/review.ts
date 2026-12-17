// The board a team that keeps up with it would have: today's cards still new, a few being looked
// at, a few waiting on somebody, and the rest closed with what came of them.
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import { DAY_MS } from '../config/time.js';
import { columns, db } from '../db/client.js';
import { event, eventComment, type User } from '../db/schema.js';
import { addComment, reviewEvent } from '../domain/events/index.js';

const IN_REVIEW = 4;
const ACTION_NEEDED = 3;
const HOUR_MS = 3_600_000;
const STEP_MS = 5 * 60_000;

/// What a reviewer would write, by the type the card is about.
const OUTCOMES: Record<string, string> = {
  distraction: 'Talked to the driver; eyes back on the road. Noted on their record.',
  phone_use: 'Driver reminded of the phone policy; second notice this month.',
  no_seatbelt: 'Driver warned. Seatbelt check added to the morning briefing.',
  fatigue: 'Driver took a rest break. Shift pattern reviewed with dispatch.',
  forward_collision: 'Following distance discussed with the driver. No damage.',
  lens_blocked: 'Camera cleaned at the depot.',
  overspeed: 'Speed noted on the driver’s record.',
};
const FALSE_ALARM = 'Footage shows normal driving; false alarm.';
const WAITING = 'Waiting for the driver’s statement before closing this.';
const SEEN = 'Watched the clip, the alarm is right. Calling the driver after the shift.';

/**
 * Works the stand's board as of `now`, through the same review a person makes, then dates each move
 * to an hour or a few after its event, as a team that reviews the same day would have made it.
 * Only the stand's own cards still new are touched, so a second fill leaves what the first one
 * decided and an organisation's real cards are never worked.
 */
export async function reviewBoard(
  team: User[],
  vehicleIds: string[],
  now = Date.now(),
): Promise<void> {
  const [lead, second] = team.filter((one) => one.role === 'operator');
  if (!lead || !second) return;
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const cards = await db
    .select({ id: event.id, type: event.type, occurredAt: event.occurredAt })
    .from(event)
    .where(
      and(
        inArray(event.vehicleId, vehicleIds),
        eq(event.onBoard, true),
        eq(event.reviewStatus, 'new'),
        lt(event.occurredAt, new Date(today)),
      ),
    )
    .orderBy(desc(event.occurredAt));
  for (const [i, one] of cards.entries()) {
    const owner = i % 2 === 0 ? lead : second;
    const as = { id: owner.id, name: owner.name };
    await reviewEvent(one.id, { assigneeId: owner.id }, { id: lead.id, name: lead.name });
    if (i < IN_REVIEW) {
      await reviewEvent(one.id, { status: 'in_review' }, as);
    } else if (i < IN_REVIEW + ACTION_NEEDED) {
      await reviewEvent(one.id, { status: 'action_needed' }, as);
      await addComment(one.id, as, WAITING);
    } else {
      if (i % 4 === 0) await addComment(one.id, as, SEEN);
      await reviewEvent(one.id, { status: 'done' }, as);
      const outcome = i % 7 === 0 ? FALSE_ALARM : (OUTCOMES[one.type] ?? FALSE_ALARM);
      await reviewEvent(one.id, { outcome }, as);
    }
    await backdate(one.id, one.occurredAt.getTime() + (1 + (i % 4)) * HOUR_MS, now);
  }
}

/// Spreads a card's thread a few minutes apart from `from`, and the card's last move with it.
async function backdate(id: string, from: number, now: number): Promise<void> {
  const thread = await db
    .select(columns(eventComment))
    .from(eventComment)
    .where(eq(eventComment.eventId, id))
    .orderBy(asc(eventComment.at), asc(eventComment.id));
  const start = Math.min(from, now - thread.length * STEP_MS);
  let at = start;
  for (const [i, line] of thread.entries()) {
    at = start + i * STEP_MS;
    await db
      .update(eventComment)
      .set({ at: new Date(at) })
      .where(eq(eventComment.id, line.id));
  }
  await db
    .update(event)
    .set({ reviewAt: new Date(at) })
    .where(eq(event.id, id));
}
