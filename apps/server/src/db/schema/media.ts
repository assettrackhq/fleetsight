import {
  MEDIA_KINDS,
  MEDIA_SOURCES,
  MEDIA_STATUS,
  PULL_MODES,
  PULL_STATES,
  QUALITIES,
} from '@routly/contract';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { event } from './events.js';
import { vehicle } from './fleet.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// A file whose owning row is gone, remembered before commit until the store confirms its removal.
export const pendingFileDrop = pgTable(
  'pending_file_drop',
  {
    orgId: orgId(),
    storageKey: text('storage_key').notNull(),
    askedAt: stamp('asked_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.storageKey] }), byOrg('pending_file_drop', t)],
);

/// One live recording: every camera watched together, from the first one on to the last one off.
/// The gateway files each camera as its own clip; this is what holds them together as one item.
export const recording = pgTable(
  'recording',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id').references(() => vehicle.id, { onDelete: 'cascade' }),
    ident: text('ident').notNull(),
    startedAt: stamp('started_at').notNull(),
    /// Null while it runs, and for good when the browser that ran it went away mid-way.
    endedAt: stamp('ended_at'),
    eventId: text('event_id').references(() => event.id, { onDelete: 'set null' }),
    /// Thrown away: its clips are deleted, and one the gateway delivers later is not kept.
    discarded: boolean('discarded').notNull().default(false),
    by: text('by'),
  },
  (t) => [index('recording_ident_started').on(t.ident, t.startedAt), byOrg('recording', t)],
);

export const media = pgTable(
  'media',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    key: text('key').notNull(),

    ident: text('ident').notNull(),
    vehicleId: text('vehicle_id').references(() => vehicle.id, { onDelete: 'set null' }),
    eventId: text('event_id').references(() => event.id, { onDelete: 'set null' }),
    recordingId: text('recording_id').references(() => recording.id, { onDelete: 'set null' }),
    kind: text('kind', { enum: MEDIA_KINDS }).notNull(),
    /// Where the file came from, which is not the same question as what it is: an alarm clip,
    /// a recorded live tile and a pull off the card are all clips and are looked for apart.
    source: text('source', { enum: MEDIA_SOURCES }).notNull().default('event'),
    /// Absent when the file name did not follow the standard: a clip filed under the wrong
    /// camera is worse than one the console asks a human about.
    channel: integer('channel'),
    startedAt: stamp('started_at').notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    status: text('status', { enum: MEDIA_STATUS }).notNull().default('ready'),
    /// A path under FS_MEDIA_DIR, which is also the only thing media serving will join.
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull().default(''),
    fileName: text('file_name').notNull().default(''),
    /// When retention will take it. Null until the sweep has seen it.
    expiresAt: stamp('expires_at'),
    /// Retention leaves the file alone until this passes, whatever `expiresAt` says: a clip in a
    /// dispute outlives the days an install keeps. Null is the ordinary clip.
    heldUntil: stamp('held_until'),
    /// Why it is held, in the words of whoever held it: the one thing a full disk cannot tell you.
    heldReason: text('held_reason'),
    heldByName: text('held_by_name'),
    heldAt: stamp('held_at'),
    /// A name somebody gave the story, kept on every file of it so whichever leads it carries it.
    title: text('title'),
    /// The story this file belongs to, worked out once at intake: the pull it arrived in, else its
    /// recording, else its event, else itself. Worked out per row instead, the library's own
    /// question — which file leads each story — reads the whole table for every row of it.
    storyKey: text('story_key').notNull().default(''),
  },
  (t) => [
    /// Within an organisation: a removed unit's ident taken up by another leaves its keys behind.
    uniqueIndex('media_key').on(t.orgId, t.key),
    index('media_event').on(t.eventId),
    index('media_recording').on(t.recordingId),
    index('media_vehicle_started').on(t.vehicleId, t.startedAt),
    index('media_expiry').on(t.status, t.expiresAt),
    /// The library's own question: what is held, and how much of the disk it holds.
    index('media_held').on(t.heldUntil),
    /// Leading file first: the story's files in the order that picks the one standing for it.
    index('media_story').on(t.storyKey, t.startedAt, t.id),
    /// Intake asks which of a batch's discarded files some row still points at.
    index('media_storage_key').on(t.storageKey),
    byOrg('media', t),
  ],
);

/**
 * A link that lets somebody with no account watch one file. The token is what the URL carries
 * and the password is kept only as a hash, so this table leaking is not the clips leaking.
 */
export const shareLink = pgTable(
  'share_link',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    mediaId: text('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    /// Every file the link opens, cameras of one story; null on links made for one file.
    mediaIds: jsonb('media_ids').$type<string[]>(),
    /// The route on a map and the sensor charts, over the files' time, go with the video.
    withMap: boolean('with_map').notNull().default(false),
    withSensors: boolean('with_sensors').notNull().default(false),
    /// Scrypt, the same as a person's password: a share is an account for one clip.
    passwordHash: text('password_hash').notNull(),
    createdById: text('created_by_id'),
    /// Copied, not joined: who shared a clip must stay readable after they leave.
    createdByName: text('created_by_name').notNull().default(''),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    revokedAt: stamp('revoked_at'),
    opens: integer('opens').notNull().default(0),
  },
  (t) => [index('share_link_media').on(t.mediaId), byOrg('share_link', t)],
);

/**
 * One pull off a camera's card. A queue is what makes "that modem is busy" visible instead of
 * making it everybody's problem: one transfer per vehicle, and the rest wait their turn.
 */
export const sdRequest = pgTable(
  'sd_request',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    /// Several channels over the same window count as one request: it is one transfer.
    channels: jsonb('channels').notNull().$type<number[]>(),
    from: stamp('from').notNull(),
    to: stamp('to').notNull(),
    /// 'when_online' is free bytes: the camera holds the file until it is somewhere that does
    /// not charge three euros a gigabyte.
    mode: text('mode', { enum: PULL_MODES }).notNull().default('now'),
    /// Which of the camera's two recordings is sent: 'sd' the sub stream, 'hd' the main one.
    quality: text('quality', { enum: QUALITIES }).notNull().default('sd'),
    status: text('status', { enum: PULL_STATES }).notNull().default('queued'),
    progress: doublePrecision('progress').notNull().default(0),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    /// The media rows the transfer produced, so the console can link to what it asked for.
    mediaIds: jsonb('media_ids').notNull().$type<string[]>(),
    error: text('error'),
    askedByName: text('asked_by_name').notNull().default(''),
    /// The card the pull was asked from, which takes its files as clips when they land.
    eventId: text('event_id').references(() => event.id, { onDelete: 'set null' }),
    askedAt: stamp('asked_at').notNull().defaultNow(),
    /// A camera that refuses five times is not going to answer the sixth, and one that took
    /// the order and never dialled must not block its own queue forever.
    attempts: integer('attempts').notNull().default(0),
    sentAt: stamp('sent_at'),
  },
  (t) => [
    index('sd_request_queue').on(t.status, t.askedAt),
    index('sd_request_vehicle').on(t.vehicleId, t.askedAt),
    byOrg('sd_request', t),
  ],
);

export type Media = Row<typeof media>;

export type ShareLink = Row<typeof shareLink>;

export type SdRequest = Row<typeof sdRequest>;

/**
 * Comments on a story that is no event: keyed by the story (a recording, a pull or a lone file),
 * not by one file, so every camera of it shares one thread. A story that is an event uses the
 * event's own thread instead.
 */
export const storyComment = pgTable(
  'story_comment',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    storyId: text('story_id').notNull(),
    authorId: text('author_id').notNull(),
    authorName: text('author_name').notNull().default(''),
    body: text('body').notNull(),
    at: stamp('at').notNull().defaultNow(),
  },
  (t) => [index('story_comment_story').on(t.storyId, t.at), byOrg('story_comment', t)],
);
