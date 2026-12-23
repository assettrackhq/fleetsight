// A trip's own thread: its notes and the changes to its purpose, and the cards that happened
// during it. The trip itself, its purpose and its track are in telemetry.ts.
import { z } from 'zod';
import { comment, relatedEvent, tripRef } from './events.js';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

/// One trip with its thread, oldest first, whose lines of kind `comment` are its notes, and every
/// card of its unit between `begin` and `end`.
export const tripThread = answer({
  trip: tripRef,
  thread: z.array(comment),
  events: z.array(relatedEvent),
}).meta({ id: 'TripThread' });
export type TripThread = z.infer<typeof tripThread>;

export const tripCommentBody = z
  .object({
    begin: isoDate.describe('The trip start, which is how a trip is named.'),
    body: z.string().min(1),
  })
  .meta({ id: 'TripCommentBody' });
export type TripCommentBody = z.infer<typeof tripCommentBody>;

export const TRIP_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/vehicles/{id}/trips/thread',
    summary: "One trip's thread and the cards that happened during it.",
    action: null,
    query: z.object({ begin: z.string().describe('The trip start, an ISO timestamp.') }),
    answers: { 200: tripThread, 400: apiError, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{id}/trips/comments',
    summary: 'Add a note to a trip.',
    action: 'card.write',
    body: tripCommentBody,
    answers: {
      201: comment,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
];
