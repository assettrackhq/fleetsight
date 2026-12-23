// Footage still on the camera's card: what the card holds, and the queue of pulls off it. Every
// read here goes through the gateway, which is why these are the only routes that answer 502 or 503.
import { z } from 'zod';
import {
  answer,
  apiError,
  bytes,
  groupsParam,
  isoDate,
  okAnswer,
  paged,
  pageQuery,
} from './primitives.js';
import type { Route } from './route.js';

export const PULL_STATES = ['queued', 'waiting', 'running', 'done', 'failed'] as const;
export type PullStatus = (typeof PULL_STATES)[number];

/// 'now' asks the camera at once; 'when_online' waits for it to dial in.
export const PULL_MODES = ['now', 'when_online'] as const;
export type PullMode = (typeof PULL_MODES)[number];

/// A camera records two streams of everything: 'sd' is the light sub stream, 'hd' the main one.
export const QUALITIES = ['sd', 'hd'] as const;
export type Quality = (typeof QUALITIES)[number];

/// What the card holds for a window, before anything is pulled off it.
export const sdClip = answer({
  channel: z.number().int(),
  begin: isoDate,
  end: isoDate,
  sizeBytes: z.number().int(),
}).meta({ id: 'SdClip' });
export type SdClip = z.infer<typeof sdClip>;

/// `offline` says the camera has not dialled in, so its card could not be read at all.
export const sdClips = answer({
  clips: z.array(sdClip),
  offline: z.boolean().optional(),
}).meta({ id: 'SdClips' });
export type SdClips = z.infer<typeof sdClips>;

/// One pull off a card, from asked to arrived. `mediaIds` fills in as the files land.
export const sdRequest = answer({
  id: z.string(),
  vehicleId: z.string(),
  vehicleName: z.string(),
  channels: z.array(z.number().int()),
  from: isoDate,
  to: isoDate,
  mode: z.enum(PULL_MODES),
  quality: z.enum(QUALITIES),
  status: z.enum(PULL_STATES),
  progress: z.number().describe('0 to 1.'),
  sizeBytes: z.number().int(),
  mediaIds: z.array(z.string()),
  error: z.string().nullable(),
  askedBy: z.string(),
  askedAt: isoDate,
  attempts: z.number().int(),
  dueAt: isoDate
    .nullable()
    .describe('When the camera stops getting the benefit of the doubt; null until it is asked.'),
  sentAt: isoDate.nullable(),
  eventId: z
    .string()
    .nullable()
    .describe('The card the pull was asked from, which takes its files.'),
}).meta({ id: 'SdRequest' });
export type SdRequest = z.infer<typeof sdRequest>;

export const sdRequests = answer({ requests: z.array(sdRequest), ...paged }).meta({
  id: 'SdRequests',
});
export type SdRequests = z.infer<typeof sdRequests>;

/// `when_online` waits for a camera that is not there; `now` fails instead of waiting.
export const newPull = z
  .object({
    vehicleId: z.string(),
    channels: z.array(z.number().int()).min(1),
    from: z.string(),
    to: z.string(),
    mode: z.enum(PULL_MODES).optional(),
    quality: z
      .enum(QUALITIES)
      .optional()
      .describe('The sub stream unless the main one is asked for.'),
    card: z
      .object({ at: z.string(), note: z.string().optional() })
      .optional()
      .describe('Also a card on the board at `at`, with the note as its first comment.'),
  })
  .meta({ id: 'NewPull' });
export type NewPull = z.infer<typeof newPull>;

export const SD_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/vehicles/{vehicleId}/sd',
    summary: "What the camera's card holds over a window. Needs the gateway.",
    action: null,
    query: z.object({ from: z.string(), to: z.string() }),
    answers: {
      200: sdClips,
      400: apiError,
      401: apiError,
      404: apiError,
      413: apiError,
      502: apiError,
      503: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{vehicleId}/frame',
    summary: 'A still off the card at one second, kept once fetched. Needs the gateway.',
    action: null,
    query: z.object({ channel: z.string(), at: z.string() }),
    kind: 'file',
    serves: 'image/jpeg',
    answers: {
      200: bytes,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
      500: apiError,
      502: apiError,
      503: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/sd/requests',
    summary: 'A page of the queue of pulls, newest first.',
    action: null,
    query: pageQuery.extend({
      units: z
        .string()
        .optional()
        .describe('Vehicle ids, comma-separated or repeated; narrows to their pulls.'),
      groups: groupsParam,
    }),
    answers: { 200: sdRequests, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/sd/requests',
    summary: 'Ask for a window off a card. The files arrive in the library.',
    action: 'sd.request',
    body: newPull,
    answers: {
      201: sdRequest,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/sd/requests/{id}/retry',
    summary: 'Ask again for a pull that failed.',
    action: 'sd.request',
    answers: {
      200: sdRequest,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'delete',
    path: '/v1/sd/requests/{id}',
    summary: 'Drop a pull from the queue, unless the camera is already sending it.',
    action: 'sd.request',
    answers: {
      200: okAnswer,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
];
