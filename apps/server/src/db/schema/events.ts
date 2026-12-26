import { CARD_STATUS, EVENT_COMMENT_KINDS, WEATHER_SOURCES } from '@routly/contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { user } from './access.js';
import { vehicle } from './fleet.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

export const event = pgTable(
  'event',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    /// The gateway's idempotency key. The same alarm redelivered carries the same key.
    key: text('key').notNull(),

    ident: text('ident').notNull(),
    vehicleId: text('vehicle_id').references(() => vehicle.id, { onDelete: 'set null' }),
    type: text('type').notNull(),
    severity: integer('severity').notNull().default(0),
    confidence: doublePrecision('confidence'),
    occurredAt: stamp('occurred_at').notNull(),
    receivedAt: stamp('received_at').notNull(),
    lat: doublePrecision('lat'),
    lon: doublePrecision('lon'),
    speedKmh: doublePrecision('speed_kmh'),
    channel: integer('channel'),
    /// The T/JSATL12 alarm number: what ties attachments to this event.
    alarmNo: text('alarm_no'),
    source: text('source').notNull().default(''),
    detail: jsonb('detail').notNull().default({}),

    /// Whether this event is a card at all. Ingest stores every event off the board, kept as a
    /// record nobody is asked to read; an alert's task action is what puts one on it.
    onBoard: boolean('on_board').notNull().default(true),
    /// An event is a card on a board: someone picks it up, someone has to act, then it is done.
    /// Four states, because three of them are work and the fourth is the only way out.
    /// When this install stored the event, which `receivedAt` is not: that is the gateway's clock,
    /// and a batch it posts late would land behind a reader's letter cursor and never be mailed.
    ingestedAt: stamp('ingested_at'),
    reviewStatus: text('review_status', {
      enum: CARD_STATUS,
    })
      .notNull()
      .default('new'),
    reviewAt: stamp('review_at'),
    /// Who owns the card. A person removed from the install leaves their cards unassigned rather
    /// than taking the work with them.
    assigneeId: text('assignee_id').references(() => user.id, { onDelete: 'set null' }),
    /// What came of it, in a person's own words: a word with the driver, a repair, a false alarm.
    /// Free text on purpose — a fixed list of outcomes would be wrong by the second install.
    outcome: text('outcome'),

    /// The weather it happened in, all five or none: written once by the weather job and never
    /// worked out again. `weatherAt` is the start of the hour the values are for, and `iceRisk` the
    /// flag as the thresholds of that day gave it.
    weatherAt: stamp('weather_at'),
    temperatureC: doublePrecision('temperature_c'),
    precipitationMm: doublePrecision('precipitation_mm'),
    iceRisk: boolean('ice_risk'),
    weatherSource: text('weather_source', { enum: WEATHER_SOURCES }),
  },
  (t) => [
    /// Within an organisation: a removed unit's ident taken up by another leaves its keys behind.
    uniqueIndex('event_key').on(t.orgId, t.key),
    index('event_occurred').on(t.occurredAt),
    index('event_vehicle_occurred').on(t.vehicleId, t.occurredAt),
    index('event_review').on(t.reviewStatus, t.occurredAt),
    /// Covers the unit list's open-task count, which then reads no event row: the organisation is
    /// in it for the row policy, and the many events that are no task are not.
    index('event_open_vehicle')
      .on(t.orgId, t.vehicleId)
      .where(sql`${t.onBoard} and ${t.reviewStatus} <> 'done'`),
    index('event_alarm_no').on(t.alarmNo),
    index('event_ingested').on(t.ingestedAt),
    /// The distinct types the settings screen offers, read without touching an event row.
    index('event_type').on(t.orgId, t.type),
    /// The board's own query: one person's open cards, newest first.
    index('event_assignee').on(t.assigneeId, t.reviewStatus, t.occurredAt),
    /// Canonical N9M sensor pages walk one unit in either direction, including an exact event
    /// cursor at a millisecond shared with telemetry or another event.
    index('event_n9m_sensor_read')
      .on(t.orgId, t.ident, t.occurredAt, sql`${t.id} collate "C"`)
      .where(sql`${t.source} = 'n9m/105' and ${t.detail} ->> 'alarm.type' = '105'`),
    byOrg('event', t),
  ],
);

/**
 * The thread on one event: what people said while they decided. A comment is the record of a
 * decision, so it outlives the account that wrote it — the author's id and name are copied in,
 * not looked up, and deleting the person leaves the thread readable.
 */
export const eventComment = pgTable(
  'event_comment',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    authorId: text('author_id').notNull(),
    authorName: text('author_name').notNull().default(''),
    /// A comment, or a move somebody made (status, assignee, outcome): the thread is the history.
    kind: text('kind', { enum: EVENT_COMMENT_KINDS }).notNull().default('comment'),
    body: text('body').notNull(),
    at: stamp('at').notNull().defaultNow(),
  },
  (t) => [index('event_comment_event').on(t.eventId, t.at), byOrg('event_comment', t)],
);

export type Event = Row<typeof event>;
