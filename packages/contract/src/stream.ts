// The one open connection a console holds, and the few words that come down it. Its body is a
// `text/event-stream`, so the contract cannot describe it as an answer; the shape of one message is
// described here all the same, because the console and the SDK read it and a hand-written copy of a
// wire shape is what this package exists to prevent.
import { z } from 'zod';
import { answer, apiError, bytes, isoDate } from './primitives.js';
import type { Route } from './route.js';

/**
 * What the server says down the stream. Every kind but `alarm` is a signal and carries nothing: the
 * screen that shows the thing already knows how to read it, so it asks again. An alarm carries the
 * few words a notification is written from, because a console in another tab has nobody to ask.
 */
export const alarm = answer({
  kind: z.literal('alarm'),
  id: z.string().nullable().describe('The card, or null for an alert that put none on the board.'),
  unit: z.string().describe("The unit's name, or its ident when it has no name yet."),
  /// Null for a camera no unit is fitted to yet. With `groups` it is what a person's own filters
  /// are asked about, which the tab does before it shows a notification.
  unitId: z.string().nullable(),
  groups: z.array(z.string()),
  type: z.string(),
  severity: z.number().int(),
  at: isoDate,
  /// An alert's pop-up names the people it is for, and only their streams carry it. Absent is a
  /// card every console hears, narrowed by each person's own filters.
  to: z.array(z.string()).optional(),
}).meta({ id: 'Alarm' });
export type Alarm = z.infer<typeof alarm>;

export const shout = z
  .discriminatedUnion('kind', [
    alarm,
    answer({ kind: z.literal('events') }).describe(
      'Cards changed. Whoever shows cards asks again.',
    ),
    answer({ kind: z.literal('units') }).describe('Positions landed. The map and the list ask.'),
  ])
  .meta({ id: 'Shout' });
export type Shout = z.infer<typeof shout>;

export const STREAM_ROUTES: Route[] = [
  {
    /**
     * `file` because the body is an event stream and not one JSON answer: the drift check would have
     * nothing to parse, and the row exists so the surface test still names the path. 503 is the
     * install already holding as many streams as it will; the console falls back to asking on a
     * timer, which is what it did before this route existed.
     */
    method: 'get',
    path: '/v1/stream',
    summary: 'What happened, the moment it happened. One per console tab.',
    action: null,
    kind: 'file',
    serves: 'a text/event-stream of `Shout`, and a comment every few seconds to keep it open',
    answers: { 200: bytes, 401: apiError, 503: apiError },
  },
];
