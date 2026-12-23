import { z } from 'zod';
import { mediaRow } from './media/index.js';
import {
  answer,
  apiError,
  bytes,
  cardFilters,
  commentBody,
  eventQuery,
  isoDate,
} from './primitives.js';
import type { Route } from './route.js';
import { PURPOSES } from './telemetry.js';
import { eventWeather } from './weather.js';

/// What a line on a thread is: a card's thread holds the first four, a trip's holds `comment` and
/// `purpose`.
export const EVENT_COMMENT_KINDS = ['comment', 'status', 'assignee', 'outcome'] as const;
export const TRIP_COMMENT_KINDS = ['comment', 'purpose'] as const;
export const COMMENT_KINDS = [...EVENT_COMMENT_KINDS, 'purpose'] as const;

/// A card on the board: someone picks it up, someone has to act, then it is done. Four states,
/// because three of them are work and the fourth is the only way out.
export const CARD_STATUS = ['new', 'in_review', 'action_needed', 'done'] as const;
export type CardStatus = (typeof CARD_STATUS)[number];

export const cardStatus = z.enum(CARD_STATUS).meta({ id: 'CardStatus' });

/**
 * The event as the board shows it: the stored row, plus the two things the row cannot carry —
 * the place the coordinates resolve to, and how many comments people have left. The gateway's
 * idempotency key and whether an alert put it on the board stay on the server, which is why they
 * are not here.
 */
export const eventRow = answer({
  id: z.string(),
  ident: z.string().describe('The camera that filed it.'),
  vehicleId: z.string().nullable(),
  type: z.string().describe('An install names its own types; this is not a fixed list.'),
  severity: z.number().int(),
  confidence: z.number().nullable(),
  occurredAt: isoDate,
  receivedAt: isoDate.describe('When the gateway handed it over, which may be much later.'),
  position: answer({
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    speed: z.number().nullable().describe('km/h.'),
  }).meta({ id: 'EventPosition' }),
  channel: z.number().int().nullable(),
  alarmNo: z.string().nullable(),
  source: z.string(),
  detail: z.unknown().describe('Whatever the camera sent that has no column of its own.'),
  reviewStatus: cardStatus,
  reviewAt: isoDate.nullable().describe('When the card last moved; null while it is new.'),
  assigneeId: z.string().nullable(),
  outcome: z.string().nullable().describe("What came of it, in a person's own words."),
  weather: eventWeather
    .nullable()
    .describe('At its place and time. Null when it is not known, which does not mean no ice.'),
  address: z.string().nullable().describe('Null when there are no coordinates to resolve.'),
  comments: z.number().int().describe('Comments only; the moves in the thread are not counted.'),
}).meta({ id: 'Event' });
export type Event = z.infer<typeof eventRow>;

/// One row of the board: the event and the unit it belongs to, named so a list needs no second
/// call. `clipId` is the newest ready clip, which is what a row shows as its thumbnail;
/// `clipIds` is the newest of each camera, so a tile can show every lens.
export const eventCard = answer({
  event: eventRow,
  vehicleName: z.string().nullable(),
  vehiclePlate: z.string().nullable(),
  clipId: z.string().nullable(),
  clipIds: z
    .array(z.string())
    .describe('The newest ready clip of each camera, by channel, at most four.'),
}).meta({ id: 'EventCard' });
export type EventCard = z.infer<typeof eventCard>;

/// `total` counts the cards the filters match, not the ones this page holds.
export const eventPage = answer({
  events: z.array(eventCard),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
}).meta({ id: 'EventPage' });
export type EventPage = z.infer<typeof eventPage>;

/// The numbers over the columns. `mine` is the badge on "My work": the caller's cards that still
/// need something, so it is the one count that differs per person.
export const boardCounts = answer({
  new: z.number().int(),
  in_review: z.number().int(),
  action_needed: z.number().int(),
  done: z.number().int(),
  mine: z.number().int(),
}).meta({ id: 'BoardCounts' });
export type BoardCounts = z.infer<typeof boardCounts>;

const spot = answer({ lat: z.number(), lon: z.number() });

/// One hexagon events cluster in.
export const eventHotspot = answer({
  cell: z.string().describe('The H3 index of the hexagon.'),
  events: z.number().int(),
  name: z
    .string()
    .describe('What a report grouped by place calls it: the street address, then the centre.'),
  address: z.string().nullable().describe('At its busiest spot; null until the install knows it.'),
  centre: spot,
  corners: z.array(spot).describe('Its outline, in order; the first is not repeated at the end.'),
}).meta({ id: 'EventHotspot' });
export type EventHotspot = z.infer<typeof eventHotspot>;

export const eventHotspots = answer({
  hotspots: z.array(eventHotspot).describe('Densest first, as many as the install shows.'),
  events: z
    .number()
    .int()
    .describe(
      'Every event with a position that was asked about, in a listed hexagon or not. Like a report, it leaves out the events of a unit that was deleted.',
    ),
}).meta({ id: 'EventHotspots' });
export type EventHotspots = z.infer<typeof eventHotspots>;

/// A comment, or a move somebody made: the thread is the history. The author's id and name are
/// copied in rather than joined, so the thread stays readable after the account is gone. An event's
/// thread and a trip's share this one shape; a trip's lines have no event, its comments are its
/// notes, and its one move is `purpose`.
export const comment = answer({
  id: z.string(),
  eventId: z.string().nullable().describe("Null on a trip's thread."),
  authorId: z.string(),
  authorName: z.string(),
  kind: z.enum(COMMENT_KINDS),
  body: z.string(),
  at: isoDate,
}).meta({ id: 'Comment' });
export type Comment = z.infer<typeof comment>;

export const commentList = answer({ comments: z.array(comment) }).meta({ id: 'CommentList' });

/// A trip as a card names it: by the moment it began, with what a person said it was for.
export const tripRef = answer({
  begin: isoDate.describe('The trip start, which is how a trip is named.'),
  end: isoDate,
  purpose: z.enum(PURPOSES).nullable(),
}).meta({ id: 'TripRef' });
export type TripRef = z.infer<typeof tripRef>;

/// Another card on the same unit near this one, as a list row names it.
export const relatedEvent = answer({
  id: z.string(),
  type: z.string(),
  occurredAt: isoDate,
  reviewStatus: cardStatus,
  assigneeId: z.string().nullable(),
  assigneeName: z.string().nullable(),
}).meta({ id: 'RelatedEvent' });
export type RelatedEvent = z.infer<typeof relatedEvent>;

/// One card with everything the screen needs: its clips, its whole thread, the trip it happened in
/// and the other cards around it.
export const eventDetails = answer({
  ...eventCard.shape,
  media: z.array(mediaRow),
  thread: z.array(comment),
  trip: tripRef
    .nullable()
    .describe('The trip on its unit that holds the moment; null when parked.'),
  related: z
    .array(relatedEvent)
    .describe(
      'The other cards of that trip, or of the moments either side when there is none; oldest first.',
    ),
}).meta({ id: 'EventDetails' });
export type EventDetails = z.infer<typeof eventDetails>;

/**
 * A patch on a card. Only what the call carries is touched: the console sends one key at a time,
 * so an absent key must not wipe a note or an owner someone already set. `null` is how a key is
 * cleared, which is why clearing and leaving alone cannot be the same value.
 */
export const eventReview = z
  .object({
    status: cardStatus.optional(),
    assigneeId: z.string().nullable().optional().describe('A user id, or null to unassign.'),
    outcome: z.string().nullable().optional(),
  })
  .meta({ id: 'EventReview' });
export type EventReview = z.infer<typeof eventReview>;

export { type CommentBody, commentBody } from './primitives.js';

export const EVENT_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/events',
    summary: 'A filtered page of cards, newest first.',
    action: null,
    readerZone: true,
    query: eventQuery,
    answers: { 200: eventPage, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/events/counts',
    summary:
      "The numbers over the board's columns, under the list's filters; every column is counted.",
    action: null,
    readerZone: true,
    query: cardFilters,
    answers: { 200: boardCounts, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/events/hotspots',
    summary: 'The hexagons most events fell in, on the board or not, densest first.',
    action: null,
    readerZone: true,
    query: cardFilters.pick({ type: true, from: true, to: true }),
    answers: { 200: eventHotspots, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/events/{id}',
    summary: 'One card with its clips and its thread.',
    action: null,
    answers: { 200: eventDetails, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/events/{id}/comments',
    summary: "One card's thread, oldest first.",
    action: null,
    answers: { 200: commentList, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/events/{id}/review',
    summary: 'Move a card: its state, its owner, what came of it. Each move joins the thread.',
    action: 'card.write',
    body: eventReview,
    answers: {
      200: eventCard,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/events/{id}/comments',
    summary: 'Say something on a card.',
    action: 'card.write',
    body: commentBody,
    answers: {
      201: comment,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/events/{id}/package',
    summary:
      'The card, its thread and its clips as one zip to hand to somebody outside: report.json and every file.',
    action: 'media.download',
    kind: 'file',
    serves: 'application/zip',
    answers: {
      200: bytes,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
      500: apiError,
    },
  },
];
