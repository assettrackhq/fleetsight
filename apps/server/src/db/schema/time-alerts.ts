import type { TimeOccurrence } from '@routly/contract';
import { relations } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { byOrg, orgId, stamp } from './shared.js';

export type StoredRecipient = Omit<TimeOccurrence['recipients'][number], 'error'> & {
  error?: string;
  /** Persistence-only retry evidence; `shownOccurrence` does not expose implementation state. */
  providerAttempted?: boolean;
};

/** Organisation settings are read for the next slot; definition edits never pretend a unit fired. */
export const timeAlert = pgTable(
  'time_alert',
  {
    id: text('id').primaryKey(),
    orgId: orgId(),
    name: text('name').notNull(),
    wallTime: text('wall_time').notNull(),
    days: jsonb('days').$type<number[]>().notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    recipientIds: jsonb('recipient_ids').$type<string[]>().notNull(),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: text('created_by').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [byOrg('time_alert', t), index('time_alert_name').on(t.orgId, t.name)],
);
export type TimeAlertRow = typeof timeAlert.$inferSelect;

/** A durable claim fences each occurrence. Recipient rows themselves remember partial success. */
export const timeOccurrence = pgTable(
  'time_occurrence',
  {
    id: text('id').primaryKey(),
    orgId: orgId(),
    alertId: text('alert_id')
      .notNull()
      .references(() => timeAlert.id, { onDelete: 'cascade' }),
    alertName: text('alert_name').notNull(),
    wall: text('wall').notNull(),
    zone: text('zone').notNull(),
    scheduledAt: stamp('scheduled_at'),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    recipients: jsonb('recipients').$type<StoredRecipient[]>().notNull(),
    status: text('status').$type<TimeOccurrence['status']>().notNull().default('pending'),
    result: text('result').notNull().default('Waiting for the scheduled wall time.'),
    tries: integer('tries').notNull().default(0),
    processingAt: stamp('processing_at'),
    processingToken: text('processing_token'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    byOrg('time_occurrence', t),
    uniqueIndex('time_occurrence_boundary').on(t.alertId, t.wall),
    index('time_occurrence_due').on(t.orgId, t.processingAt, t.scheduledAt),
    index('time_occurrence_history').on(t.alertId, t.createdAt, t.id),
  ],
);
export type TimeOccurrenceRow = typeof timeOccurrence.$inferSelect;
export const timeAlertRelations = relations(timeAlert, ({ many }) => ({
  occurrences: many(timeOccurrence),
}));
export const timeOccurrenceRelations = relations(timeOccurrence, ({ one }) => ({
  alert: one(timeAlert, { fields: [timeOccurrence.alertId], references: [timeAlert.id] }),
}));
