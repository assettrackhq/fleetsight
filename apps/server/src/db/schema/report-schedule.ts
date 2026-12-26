import {
  REPORT_RUN_STATUSES,
  REPORT_SCHEDULE_CADENCES,
  REPORT_SCHEDULE_DST,
  type ReportRecipientOutcome,
  type ReportRunStatus,
  type ReportScheduleCadence,
  type ReportScheduleDst,
} from '@routly/contract';
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { savedReport } from './reports.js';
import { byOrg, orgId, stamp } from './shared.js';

export type ReportRecipientOutcomeRow = ReportRecipientOutcome;

// A saved report has at most one delivery schedule. Recipients stay nullable while the schedule is
// paused so an organisation can disable delivery without first repairing a roster that may no
// longer resolve; enabling is the point where recipients and the saved report are validated again.
export const reportSchedule = pgTable(
  'report_schedule',
  {
    id: text('id').primaryKey(),
    orgId: orgId(),
    reportId: text('report_id').notNull(),
    cadence: text('cadence', { enum: REPORT_SCHEDULE_CADENCES })
      .$type<ReportScheduleCadence>()
      .notNull(),
    atTime: text('at_time').notNull(),
    dayOfWeek: integer('day_of_week'),
    dayOfMonth: integer('day_of_month'),
    zone: text('zone').notNull(),
    zoneSource: text('zone_source').notNull().default('organization'),
    recipientIds: jsonb('recipient_ids').$type<string[] | null>(),
    enabled: boolean('enabled').notNull().default(false),
    nextRunAt: stamp('next_run_at'),
    nextWall: text('next_wall'),
    nextDst: text('next_dst', { enum: REPORT_SCHEDULE_DST }).$type<ReportScheduleDst>(),
    lastRunAt: stamp('last_run_at'),
    lastStatus: text('last_status', { enum: REPORT_RUN_STATUSES }).$type<ReportRunStatus>(),
    lastError: text('last_error'),
    lastRunId: text('last_run_id'),
    /// The live member whose session created or last enabled the schedule; resolved on every run.
    principalId: text('principal_id').notNull(),
    principalName: text('principal_name').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdByName: text('created_by_name').notNull().default(''),
    updatedBy: text('updated_by').notNull(),
    updatedByName: text('updated_by_name').notNull().default(''),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('report_schedule_report').on(t.orgId, t.reportId),
    foreignKey({
      name: 'report_schedule_report_fk',
      columns: [t.orgId, t.reportId],
      foreignColumns: [savedReport.orgId, savedReport.id],
    }).onDelete('cascade'),
    index('report_schedule_due').on(t.enabled, t.nextRunAt),
    byOrg('report_schedule', t),
  ],
);

export type ReportScheduleRow = typeof reportSchedule.$inferSelect;

// One durable row per scheduled boundary. Per-recipient outcomes are data of that run, not a
// category table, and each provider attempt is committed before the next recipient is contacted.
export const reportScheduleRun = pgTable(
  'report_schedule_run',
  {
    id: text('id').primaryKey(),
    orgId: orgId(),
    scheduleId: text('schedule_id')
      .notNull()
      .references(() => reportSchedule.id, { onDelete: 'cascade' }),
    reportId: text('report_id').notNull(),
    cadence: text('cadence', { enum: REPORT_SCHEDULE_CADENCES })
      .$type<ReportScheduleCadence>()
      .notNull(),
    zone: text('zone').notNull(),
    boundaryKey: text('boundary_key').notNull(),
    wall: text('wall').notNull(),
    scheduledAt: stamp('scheduled_at'),
    dst: text('dst', { enum: REPORT_SCHEDULE_DST }).$type<ReportScheduleDst>().notNull(),
    periodFrom: text('period_from').notNull(),
    periodTo: text('period_to').notNull(),
    status: text('status', { enum: REPORT_RUN_STATUSES })
      .$type<ReportRunStatus>()
      .notNull()
      .default('pending'),
    error: text('error'),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    /// The live member whose authorization prepared the saved subject/body. An explicit retry
    /// reuses that body only for the same member; another retry actor renders it again under
    /// their current role and the latest saved definition.
    preparedBy: text('prepared_by').notNull().default(''),
    recipients: jsonb('recipients').$type<ReportRecipientOutcomeRow[]>().notNull().default([]),
    tries: integer('tries').notNull().default(0),
    processingAt: stamp('processing_at'),
    processingToken: text('processing_token'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('report_schedule_run_boundary').on(t.orgId, t.scheduleId, t.boundaryKey),
    index('report_schedule_run_history').on(t.scheduleId, t.createdAt, t.id),
    byOrg('report_schedule_run', t),
  ],
);

export type ReportScheduleRunRow = typeof reportScheduleRun.$inferSelect;
