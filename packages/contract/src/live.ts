// Watching a camera now: the commands that go through to the gateway, what a kept recording is,
// and the playlist the player reads.
import { z } from 'zod';
import { eventRow } from './events.js';
import { answer, apiError, bytes, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

/**
 * A live command. `stop` ends what is running; `record` arms the recording, which the server grants
 * only to a caller holding `video.record`, so asking for it without the action is not a refusal.
 */
export const liveBody = z
  .object({
    channel: z.number().int().optional().describe('1 by default.'),
    audio: z.boolean().optional(),
    sub: z.boolean().optional().describe('The low-rate stream, for a grid of tiles.'),
    stop: z.boolean().optional(),
    record: z.boolean().optional(),
    from: z
      .string()
      .optional()
      .describe(
        "Plays the camera's card from this moment instead of live, into the same playlist.",
      ),
  })
  .meta({ id: 'LiveBody' });

/**
 * Why a camera could not be watched, in a word the console can draw its own way: `offline` is a
 * camera that has not dialled in, `quiet` one that took the order onto a link that went silent.
 * A refusal with no fault is the gateway's own, quoted in `error`.
 */
export const CAMERA_FAULTS = ['offline', 'quiet'] as const;
export type CameraFault = (typeof CAMERA_FAULTS)[number];

export const liveError = answer({
  error: z.string(),
  fault: z.enum(CAMERA_FAULTS).optional(),
}).meta({
  id: 'LiveError',
  description: 'A refusal from a live command, with a fault code when the camera is the reason.',
});

export const recordBody = z
  .object({ channel: z.number().int().optional(), stop: z.boolean().optional() })
  .meta({ id: 'RecordBody' });

/// Every camera watched together, held as one row the clips point at. `endedAt` stays null for good
/// when the browser that started it went away mid-way.
export const recording = answer({
  id: z.string(),
  vehicleId: z.string().nullable(),
  ident: z.string(),
  startedAt: isoDate,
  endedAt: isoDate.nullable(),
  eventId: z.string().nullable(),
  discarded: z.boolean(),
  by: z.string().nullable(),
}).meta({ id: 'Recording' });
export type Recording = z.infer<typeof recording>;

export const discarded = answer({ removed: z.number().int() }).meta({ id: 'Discarded' });

/// The card a recording became, as the event table keeps it: no address and no comment count,
/// because nothing has resolved or counted anything yet. The board's own read adds both.
export const storedEvent = eventRow
  .omit({ address: true, comments: true })
  .meta({ id: 'StoredEvent' });

/// One tile of a wall: a unit's channel, one or two columns wide.
export const tile = answer({
  id: z.string(),
  vehicleId: z.string(),
  channel: z.number().int(),
  span: z.union([z.literal(1), z.literal(2)]),
}).meta({ id: 'Tile' });
export type Tile = z.infer<typeof tile>;

/// A wall somebody arranged. A layout belongs to the person who saved it, not to the install.
export const layout = answer({
  id: z.string(),
  name: z.string(),
  tiles: z.array(tile),
  updatedAt: isoDate,
}).meta({ id: 'Layout' });
export type Layout = z.infer<typeof layout>;

export const layouts = answer({ layouts: z.array(layout) }).meta({ id: 'Layouts' });
export type Layouts = z.infer<typeof layouts>;

export const newLayout = z
  .object({
    name: z.string().optional().describe("'Layout' when empty."),
    tiles: z
      .array(tile.omit({ id: true }).extend({ span: tile.shape.span.optional() }))
      .describe('A tile is given its id when the wall is read; span is 1 when absent.'),
  })
  .meta({ id: 'NewLayout' });

export const LIVE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/live/layouts',
    summary: "The caller's own walls.",
    action: null,
    answers: { 200: layouts, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/live/layouts',
    summary: 'Keep a wall.',
    action: null,
    body: newLayout,
    answers: { 201: layout, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/live/layouts/{id}',
    summary: 'Forget a wall.',
    action: null,
    answers: { 200: okAnswer, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    /**
     * The gateway's own answer, handed back with its status and content type: it says where the
     * playlist will be, in the gateway's words and not this server's, so nothing here reshapes it.
     * 503 is this install having no gateway at all, 502 the gateway refusing or unreachable,
     * 409 the camera being away and 429 the camera busy with an order already.
     */
    method: 'post',
    path: '/v1/live/{vehicleId}',
    summary: 'Start or stop watching a channel.',
    action: null,
    body: liveBody,
    kind: 'opaque',
    serves: "the gateway's own JSON, passed through",
    answers: {
      200: bytes,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: liveError,
      413: apiError,
      429: liveError,
      502: liveError,
      503: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/live/{vehicleId}/record',
    summary: 'Start or stop keeping a channel that is already streaming.',
    action: 'video.record',
    body: recordBody,
    kind: 'opaque',
    serves: "the gateway's own JSON, passed through",
    answers: {
      200: bytes,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
      502: apiError,
      503: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/live/{vehicleId}/recordings',
    summary: 'Open a recording; the clips find it as the gateway files them.',
    action: 'video.record',
    answers: { 201: recording, 401: apiError, 403: apiError, 404: apiError, 413: apiError },
  },
  {
    /**
     * One route for the three endings, because they share the lookup and the two refusals.
     * `stop` answers the recording, `event` the card it became, `discard` what was deleted. An
     * unknown word is a 404, so the status alone does not say which of the two was not found.
     */
    method: 'post',
    path: '/v1/live/{vehicleId}/recordings/{id}/{what}',
    summary: 'End a recording: stop it, keep it as a card, or throw it away.',
    action: 'video.record',
    answers: {
      200: z.union([recording, discarded]),
      201: storedEvent,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/live/{vehicleId}/{channel}/{file}',
    summary: 'The playlist and its segments, behind the same refusals as the live view.',
    action: null,
    kind: 'file',
    serves: 'an HLS playlist, or one fMP4 or MPEG-TS segment',
    answers: {
      200: bytes,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
];
