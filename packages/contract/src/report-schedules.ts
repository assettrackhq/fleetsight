import { z } from 'zod';
import { ROLES } from './plain/access.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

/// A saved report has at most one recurring delivery schedule. The zone is always an explicit
/// organisation IANA zone; a caller never supplies a personal zone for a shared schedule.
export const REPORT_SCHEDULE_CADENCES = ['daily', 'weekly', 'monthly'] as const;
export type ReportScheduleCadence = (typeof REPORT_SCHEDULE_CADENCES)[number];
export const REPORT_SCHEDULE_DST = ['normal', 'repeated', 'gap'] as const;
export type ReportScheduleDst = (typeof REPORT_SCHEDULE_DST)[number];
export const REPORT_RUN_STATUSES = ['pending', 'sent', 'partial', 'failed'] as const;
export type ReportRunStatus = (typeof REPORT_RUN_STATUSES)[number];
export const REPORT_RECIPIENT_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type ReportRecipientStatus = (typeof REPORT_RECIPIENT_STATUSES)[number];
export const REPORT_RUN_DETAIL_STATES = ['pending', 'sent', 'partial', 'failed'] as const;

const wallTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Wall time must be HH:mm.')
  .describe('Local wall time in the organisation IANA zone.');
const recipientIds = z
  .array(z.string().min(1))
  .max(200)
  .nullable()
  .optional()
  .describe(
    'Explicit console user ids. Null or empty is allowed while disabled; enabling validates every recipient and mail configuration.',
  );

export const reportScheduleBody = z
  .object({
    cadence: z.enum(REPORT_SCHEDULE_CADENCES),
    atTime: wallTime,
    dayOfWeek: z
      .number()
      .int()
      .min(1)
      .max(7)
      .optional()
      .describe('ISO weekday, Monday 1 through Sunday 7, for cadence weekly.'),
    dayOfMonth: z
      .number()
      .int()
      .min(1)
      .max(31)
      .optional()
      .describe('Day of month, clamped to the month end when that day does not exist.'),
    zone: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Optional explicit check of the current organisation IANA zone; another zone is refused.',
      ),
    recipientIds,
    enabled: z.boolean(),
  })
  .meta({ id: 'ReportScheduleBody' });
export type ReportScheduleBody = z.infer<typeof reportScheduleBody>;

export const reportSchedule = answer({
  id: z.string(),
  reportId: z.string(),
  cadence: z.enum(REPORT_SCHEDULE_CADENCES),
  atTime: wallTime,
  dayOfWeek: z.number().int().min(1).max(7).nullable(),
  dayOfMonth: z.number().int().min(1).max(31).nullable(),
  zone: z.string().describe('The organisation IANA zone used for every boundary of this schedule.'),
  zoneSource: z.string().describe('Where the persisted zone came from; always organization.'),
  recipientIds: z.array(z.string().min(1)).max(200).nullable(),
  enabled: z.boolean(),
  nextRunAt: isoDate.nullable().describe('Null while disabled, or for a DST gap wall.'),
  nextWall: z.string().nullable().describe('Local wall of the next boundary, YYYY-MM-DDTHH:mm.'),
  nextDst: z.enum(REPORT_SCHEDULE_DST).nullable(),
  lastRunAt: isoDate.nullable(),
  lastStatus: z.enum(REPORT_RUN_STATUSES).nullable(),
  lastError: z.string().nullable(),
  lastRunId: z.string().nullable(),
  principalId: z
    .string()
    .describe('The live organisation member whose session created or last enabled this schedule.'),
  principalName: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  updatedBy: z.string(),
  updatedByName: z.string(),
  createdAt: isoDate,
  updatedAt: isoDate,
}).meta({ id: 'ReportSchedule' });
export type ReportSchedule = z.infer<typeof reportSchedule>;

export const reportScheduleAnswer = answer({
  schedule: reportSchedule,
}).meta({ id: 'ReportScheduleAnswer' });

export type ReportScheduleAnswer = z.infer<typeof reportScheduleAnswer>;

export const reportRecipientOutcome = answer({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES).nullable(),
  status: z.enum(REPORT_RECIPIENT_STATUSES),
  providerAttempted: z
    .boolean()
    .describe('True once a provider exchange was started, whether or not it was accepted.'),
  outcome: z
    .object({
      sent: z.boolean(),
      attempted: z.boolean(),
      detail: z.string().optional(),
    })
    .optional()
    .describe(
      'Raw provider outcome; sent means the provider accepted, never that a person read it.',
    ),
  error: z.string().optional(),
}).meta({ id: 'ReportRecipientOutcome' });
export type ReportRecipientOutcome = z.infer<typeof reportRecipientOutcome>;

export const reportScheduleRun = answer({
  id: z.string(),
  scheduleId: z.string(),
  reportId: z.string(),
  cadence: z.enum(REPORT_SCHEDULE_CADENCES),
  zone: z.string(),
  boundaryKey: z.string(),
  wall: z.string(),
  scheduledAt: isoDate.nullable(),
  dst: z.enum(REPORT_SCHEDULE_DST),
  from: isoDate,
  to: isoDate,
  status: z.enum(REPORT_RUN_STATUSES),
  error: z.string().nullable(),
  subject: z.string(),
  body: z.string().describe('Rendered Markdown report body preserved with the run.'),
  recipients: z.array(reportRecipientOutcome),
  tries: z.number().int().nonnegative(),
  createdAt: isoDate,
  updatedAt: isoDate,
}).meta({ id: 'ReportScheduleRun' });
export type ReportScheduleRun = z.infer<typeof reportScheduleRun>;

export const reportScheduleRuns = answer({
  runs: z.array(reportScheduleRun),
}).meta({ id: 'ReportScheduleRuns' });

export type ReportScheduleRuns = z.infer<typeof reportScheduleRuns>;

export const reportScheduleRunAnswer = answer({
  run: reportScheduleRun,
  schedule: reportSchedule,
}).meta({ id: 'ReportScheduleRunAnswer' });
export type ReportScheduleRunAnswer = z.infer<typeof reportScheduleRunAnswer>;

export const REPORT_SCHEDULE_REFUSAL_FIELDS = [
  'cadence',
  'atTime',
  'dayOfWeek',
  'dayOfMonth',
  'zone',
  'recipientIds',
  'enabled',
  'mail',
] as const;
export type ReportScheduleRefusalField = (typeof REPORT_SCHEDULE_REFUSAL_FIELDS)[number];
export const reportScheduleRefusal = answer({
  error: z.string(),
  field: z.enum(REPORT_SCHEDULE_REFUSAL_FIELDS).optional(),
}).meta({ id: 'ReportScheduleRefusal' });
export type ReportScheduleRefusal = z.infer<typeof reportScheduleRefusal>;

const refused = { 401: apiError, 403: apiError, 413: apiError };
const summary = 'The recurring delivery schedule of a saved report, in the organisation zone.';
export const REPORT_SCHEDULE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/reports/saved/{id}/schedule',
    summary,
    action: 'report.run',
    answers: { 200: reportScheduleAnswer, 404: apiError, ...refused },
  },
  {
    method: 'put',
    path: '/v1/reports/saved/{id}/schedule',
    summary:
      'Create or replace a saved report schedule; pausing never validates raw recipient ids.',
    action: 'report.save',
    body: reportScheduleBody,
    answers: {
      200: reportScheduleAnswer,
      400: reportScheduleRefusal,
      404: apiError,
      409: apiError,
      ...refused,
    },
  },
  {
    method: 'delete',
    path: '/v1/reports/saved/{id}/schedule',
    summary: 'Remove a saved report schedule and stop its future boundaries.',
    action: 'report.save',
    answers: { 200: okAnswer, 404: apiError, ...refused },
  },
  {
    method: 'get',
    path: '/v1/reports/saved/{id}/schedule/runs',
    summary: 'The retained boundary runs of a saved report schedule.',
    action: 'report.run',
    answers: { 200: reportScheduleRuns, 404: apiError, ...refused },
  },
  {
    method: 'post',
    path: '/v1/reports/saved/{id}/schedule/runs/{runId}/retry',
    summary:
      'Retry the failed or partially sent recipients of one boundary under the caller’s current authorization; a sent run is never sent again.',
    action: 'report.run',
    answers: {
      200: reportScheduleRunAnswer,
      404: apiError,
      409: apiError,
      ...refused,
    },
  },
];
