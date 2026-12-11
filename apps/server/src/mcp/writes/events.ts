import { z } from 'zod';
import { atomically, CARD_STATUS, type CardStatus, lineOf } from '../../domain/core/index.js';
import { addComment } from '../../domain/events/index.js';
import { addTripLine } from '../../domain/ingest/index.js';
import { actorOf, audited } from '../caller.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once, reviewed } from './shared.js';

export const EVENT_WRITES: Record<string, ToolShape> = {
  review_event: {
    title: 'Review a card',
    /// The card id is the key here: writing the same verdict twice leaves the same card, which is
    /// why no `idempotencyKey` is taken. It is not free, though — a retry restamps `reviewAt` and
    /// writes a second audit line — so the hint promises nothing it cannot keep.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      eventId: z.string().describe('The card, from `list_events`.'),
      status: z.enum(CARD_STATUS).optional().describe('Where the card stands now.'),
      assigneeId: z.string().nullable().optional().describe('Whose it is. Null hands it back.'),
      outcome: z.string().nullable().optional().describe('Why, in a sentence somebody will read.'),
    },
    run: (input, caller) => {
      const id = String(input.eventId ?? '');
      const patch = {
        ...(input.status !== undefined ? { status: input.status as CardStatus } : {}),
        ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
        ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
      };
      return atomically(async () => await reviewed(id, patch, caller));
    },
  },

  comment_on_event: {
    title: 'Comment on a card',
    /// The thread is append-only, so two calls leave two lines: an `idempotencyKey` is the only way
    /// a retry does not say the same thing twice.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      eventId: z.string().describe('The card, from `list_events`.'),
      text: z.string().describe('What to add to the thread, as somebody will read it.'),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('comment_on_event', caller, input, async () => {
        const id = String(input.eventId ?? '');
        const text = lineOf(input.text);
        if (text === '') {
          return fail('bad_request', 'a comment needs words', 'Send `text` with the line to add.');
        }
        const added = await addComment(id, actorOf(caller), text);
        if (added === null) {
          return fail(
            'not_found',
            `no card with id ${id}`,
            'Card ids come from `list_events`. An event nobody put on the board has no thread.',
          );
        }
        await audited(caller, 'card.write', id, { comment: added.id });
        return ok(`Added to the thread on card ${id}.`, {
          id: added.id,
          eventId: added.eventId,
          authorName: added.authorName,
          body: added.body,
        });
      }),
  },

  comment_on_trip: {
    title: 'Comment on a trip',
    /// Append-only like a card's thread, so the same key guards a retry.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      unitId: z.string().describe('The unit, from `list_units`.'),
      begin: z.string().describe('The trip start, exactly as `list_trips` answers it.'),
      text: z.string().describe('What to add to the thread, as somebody will read it.'),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('comment_on_trip', caller, input, async () => {
        const id = String(input.unitId ?? '');
        const begin = new Date(String(input.begin ?? ''));
        const text = lineOf(input.text);
        if (text === '') {
          return fail('bad_request', 'a comment needs words', 'Send `text` with the line to add.');
        }
        const added = Number.isNaN(begin.getTime())
          ? null
          : await addTripLine(id, begin, actorOf(caller), text);
        if (added === null) {
          return fail(
            'not_found',
            `no trip of unit ${id} begins at ${String(input.begin ?? '')}`,
            'Take `unitId` from `list_units` and `begin` from the trip as `list_trips` answers it.',
          );
        }
        const target = `${id}@${begin.toISOString()}`;
        await audited(caller, 'trip.comment', target, { comment: added.id });
        return ok(`Added to the thread on trip ${target}.`, {
          id: added.id,
          authorName: added.authorName,
          body: added.body,
        });
      }),
  },
};
