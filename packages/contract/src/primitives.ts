import { z } from 'zod';

/// Every timestamp on the wire is a Date put through JSON.stringify, which is always UTC with
/// milliseconds. Parsing it back is the client's business, so the contract calls it a string.
export const isoDate = z.iso.datetime();

/// A calendar day, YYYY-MM-DD, with no zone of its own.
export const isoDay = z.iso.date();

/// Describing an answer means describing it completely: a field the server sends and the contract
/// does not name is drift, and an object that quietly drops it would hide exactly that.
export const answer = z.strictObject;

/// The standard GNSS fix, under the names every device's adapter produces. An answer carries the
/// members it has under `position`, so a value keeps one path from the device to the screen.
export const position = answer({
  latitude: z.number().describe('Degrees.'),
  longitude: z.number().describe('Degrees.'),
  altitude: z.number().describe('Metres.'),
  speed: z.number().describe('km/h, from GNSS.'),
  direction: z.number().int().describe('Degrees.'),
  satellites: z
    .number()
    .int()
    .nullable()
    .describe('Satellites in view; null when the device did not say.'),
});

/// What a route answers when it refuses. Every HTTP error in this server is this shape.
export const apiError = answer({
  error: z.string(),
  code: z
    .string()
    .optional()
    .describe('A stable reason to branch on, where the refusal has one: `units_locked`.'),
}).meta({
  id: 'ApiError',
  description: 'A refusal, with the reason in prose. The status says what kind.',
});

/// The answer of a call that changes something and has nothing to report back.
export const okAnswer = answer({ ok: z.literal(true) }).meta({ id: 'Ok' });

/// Unit groups a list narrows by, read as their members on the day and joined with `units`.
export const groupsParam = z
  .string()
  .optional()
  .describe('Unit group ids, comma-separated or repeated; their members join `units`.');

/// The board's filters, which the list and the column counts share. Hono hands every value over as
/// a string, and an unknown key is ignored rather than refused, so the contract describes strings
/// and stays open.
export const cardFilters = z.object({
  type: z.string().optional().describe('An event type, exactly as a card carries it.'),
  unit: z.string().optional().describe('A vehicle id.'),
  units: z
    .string()
    .optional()
    .describe('Vehicle ids, comma-separated or repeated; narrows to any of them.'),
  groups: groupsParam,
  severity: z.string().optional().describe('This severity and above.'),
  q: z
    .string()
    .optional()
    .describe('Free text over the type, the unit name, the plate and the street address.'),
  from: z.string().optional().describe('YYYY-MM-DD, an ISO moment, or epoch milliseconds.'),
  to: z.string().optional().describe('The same, inclusive of the whole day when it is a day.'),
});

/// The list's query: the board's filters, one column and one owner, and the page.
export const eventQuery = cardFilters.extend({
  review: z.string().optional().describe('One review state: new, in_review, action_needed, done.'),
  assignee: z.string().optional().describe('A user id, or `none` for the cards nobody owns yet.'),
  page: z.string().optional().describe('1-based. Anything unreadable means the first page.'),
  pageSize: z.string().optional().describe('Capped by the install; 50 by default.'),
});

/**
 * A body this contract does not describe: a file's bytes, an empty answer, or JSON another program
 * shaped. It stands in the `answers` of a route whose `kind` is `file` or `opaque`, so that every
 * status a route can return is still named and the completeness test has something to compare.
 */
export const bytes = z.unknown().meta({
  id: 'Bytes',
  description: "Not described here: see the route's `kind` and what it serves.",
});

/// A comment as it is written: on an event, or on a story of the library.
export const commentBody = z.object({ body: z.string().min(1) }).meta({ id: 'CommentBody' });
export type CommentBody = z.infer<typeof commentBody>;

/// The pager of a listing that pages and filters nothing else.
export const pageQuery = z.object({
  page: z.string().optional().describe('1-based. Anything unreadable means the first page.'),
  pageSize: z.string().optional().describe('Capped by the install; 100 by default.'),
});

/// What a paged answer says beside its rows: `total` counts every row that matches, not the page.
export const paged = {
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
};
