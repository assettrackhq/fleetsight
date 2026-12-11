// Every shape the library answers with: a file, the story its files make up, and what a hold,
// a name or a comment on that story says.
import { z } from 'zod';
import { answer, groupsParam, isoDate } from '../primitives.js';

export const MEDIA_KINDS = ['clip', 'photo', 'audio', 'other'] as const;
export const MEDIA_SOURCES = ['event', 'live', 'sd'] as const;
export const MEDIA_STATUS = ['pending', 'ready', 'gone'] as const;

export type MediaKind = (typeof MEDIA_KINDS)[number];
export type MediaSource = (typeof MEDIA_SOURCES)[number];
export type MediaStatus = (typeof MEDIA_STATUS)[number];
export const STORY_KINDS = ['recording', 'pull', 'event', 'file'] as const;

/**
 * One file as every surface hands it over: the library's list and a card's clips answer the same
 * shape. The gateway's idempotency key and the path under FS_MEDIA_DIR are not in it — one is
 * useless to a client and the other is this install's disk.
 */
export const mediaRow = answer({
  id: z.string(),
  ident: z.string().describe('The camera that filed it.'),
  vehicleId: z.string().nullable(),
  vehicleName: z.string().nullable(),
  eventId: z.string().nullable(),
  recordingId: z.string().nullable(),
  kind: z.enum(MEDIA_KINDS),
  source: z.enum(MEDIA_SOURCES).describe('Where the file came from, not what it is.'),
  channel: z.number().int().nullable().describe('Null when the file name broke the standard.'),
  startedAt: isoDate,
  durationMs: z.number().int(),
  sizeBytes: z.number().int(),
  status: z.enum(MEDIA_STATUS),
  contentType: z.string(),
  fileName: z.string(),
  expiresAt: isoDate.nullable().describe('When retention takes it; null until the sweep sees it.'),
  heldUntil: isoDate.nullable().describe('Retention leaves it alone until this passes.'),
  heldReason: z.string().nullable(),
  heldByName: z.string().nullable(),
  heldAt: isoDate.nullable().describe('When the hold was put on.'),
  title: z.string().nullable().describe('The name somebody gave the story; null for none.'),
  shared: z.boolean().describe('A link somebody can still open exists for this file.'),
}).meta({ id: 'MediaRow' });
export type MediaRow = z.infer<typeof mediaRow>;

/**
 * A row of the library: a story, not a file. Its first file stands for it and carries every file
 * of it as `parts`, so a grid shows one tile per thing that happened and not one per lens.
 */
export const mediaItem = answer({
  ...mediaRow.shape,
  parts: z
    .array(mediaRow)
    .optional()
    .describe('Every file of the story, this one included, by camera.'),
  story: z
    .object({
      kind: z.enum(STORY_KINDS),
      id: z.string(),
      by: z.string().nullable().describe('Who recorded it live or asked for it off the card.'),
      at: isoDate.nullable().describe('When they did.'),
    })
    .describe(
      'What the files came from: one live recording, one pull off the card, one event, or the file alone.',
    ),
  eventType: z.string().nullable().describe("The event's type when the story is or became one."),
}).meta({ id: 'MediaItem' });
export type MediaItem = z.infer<typeof mediaItem>;

export const mediaPage = answer({
  media: z.array(mediaItem),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
}).meta({ id: 'MediaPage' });
export type MediaPage = z.infer<typeof mediaPage>;

export const mediaQuery = z.object({
  unit: z.string().optional().describe('A vehicle id.'),
  units: z
    .string()
    .optional()
    .describe('Vehicle ids, comma-separated or repeated; narrows to any of them.'),
  groups: groupsParam,
  source: z.string().optional().describe('event, live or sd.'),
  kind: z.string().optional().describe('clip, photo, audio or other.'),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
  q: z.string().optional().describe('Part of a name given to a story.'),
});

/// What the holds cost the disk.
export const heldTotals = answer({ held: z.number().int(), sizeBytes: z.number().int() }).meta({
  id: 'HeldTotals',
});
export type HeldTotals = z.infer<typeof heldTotals>;

/// A name for the story; null or blank clears it.
export const nameBody = z.object({ title: z.string().nullable() }).meta({ id: 'NameBody' });
export const named = answer({ title: z.string().nullable() }).meta({ id: 'Named' });

/// A hold keeps retention off a clip until it is released; `days` sets an end, `reason` a note.
export const holdBody = z
  .object({
    ids: z.array(z.string()).min(1),
    days: z.number().optional(),
    reason: z.string().optional(),
  })
  .meta({ id: 'HoldBody' });
export type HoldBody = z.infer<typeof holdBody>;

/// `skipped` counts the ids that named nothing, or named a file already gone.
export const heldAnswer = answer({
  held: z.number().int(),
  heldUntil: isoDate,
  skipped: z.number().int(),
}).meta({ id: 'Held' });
export type Held = z.infer<typeof heldAnswer>;

export const releaseBody = z.object({ ids: z.array(z.string()).min(1) }).meta({
  id: 'ReleaseBody',
});
export type ReleaseBody = z.infer<typeof releaseBody>;

export const releasedAnswer = answer({ released: z.number().int() }).meta({ id: 'Released' });
export type Released = z.infer<typeof releasedAnswer>;

export const deletedAnswer = answer({ deleted: z.number().int() }).meta({ id: 'Deleted' });

/// A comment on a story. A story that is an event shares the event's thread, so a comment made
/// here shows on the event too.
export const storyComment = answer({
  id: z.string(),
  authorId: z.string(),
  authorName: z.string(),
  body: z.string(),
  at: isoDate,
}).meta({ id: 'StoryComment' });
export type StoryComment = z.infer<typeof storyComment>;
export const storyComments = answer({ comments: z.array(storyComment) }).meta({
  id: 'StoryComments',
});
export type StoryComments = z.infer<typeof storyComments>;

/** The event a story is: 201 when it was made just now, 200 when it already was one. */
export const storyEvent = answer({ eventId: z.string() }).meta({ id: 'StoryEvent' });
