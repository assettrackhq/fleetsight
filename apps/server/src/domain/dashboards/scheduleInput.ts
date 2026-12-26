// The schedule request shape checked against the contract before any storage or principal
// lookup: cadence-specific fields, the optional organization-zone check and raw recipient ids.
import {
  REPORT_SCHEDULE_REFUSAL_FIELDS,
  type ReportScheduleCadence,
  type ReportScheduleRefusalField,
  reportScheduleBody,
} from '@routly/contract';

export type ScheduleRefusal = {
  error: string;
  field?: ReportScheduleRefusalField;
  status: number;
  forbidden?: true;
};

export const refuse = (
  field: ReportScheduleRefusalField | undefined,
  error: string,
  status = 400,
): ScheduleRefusal => ({ error, ...(field ? { field } : {}), status });

const FIELDS = new Set<string>(REPORT_SCHEDULE_REFUSAL_FIELDS);

export type ParsedSchedule = {
  cadence: ReportScheduleCadence;
  atTime: string;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  zone: string | undefined;
  recipientIds: string[] | null | undefined;
  enabled: boolean;
};

export function parseScheduleInput(input: unknown): ParsedSchedule | ScheduleRefusal {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return refuse('cadence', 'cadence: choose daily, weekly or monthly');
  }
  const parsed = reportScheduleBody.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const first = typeof issue?.path[0] === 'string' ? issue.path[0] : '';
    const field = FIELDS.has(first) ? (first as ReportScheduleRefusalField) : undefined;
    return refuse(field, `${field ?? 'schedule'}: ${issue?.message ?? 'invalid'}`);
  }
  const body = parsed.data;
  if (body.cadence === 'daily') {
    if (body.dayOfWeek !== undefined)
      return refuse('dayOfWeek', 'dayOfWeek: only weekly schedules use a weekday');
    if (body.dayOfMonth !== undefined)
      return refuse('dayOfMonth', 'dayOfMonth: only monthly schedules use a day of month');
    return {
      cadence: body.cadence,
      atTime: body.atTime,
      dayOfWeek: null,
      dayOfMonth: null,
      zone: body.zone,
      recipientIds: body.recipientIds,
      enabled: body.enabled,
    };
  }
  if (body.cadence === 'weekly') {
    if (body.dayOfMonth !== undefined)
      return refuse('dayOfMonth', 'dayOfMonth: only monthly schedules use a day of month');
    if (body.dayOfWeek === undefined)
      return refuse('dayOfWeek', 'dayOfWeek: choose an ISO weekday from 1 to 7');
    return {
      cadence: body.cadence,
      atTime: body.atTime,
      dayOfWeek: body.dayOfWeek,
      dayOfMonth: null,
      zone: body.zone,
      recipientIds: body.recipientIds,
      enabled: body.enabled,
    };
  }
  if (body.dayOfWeek !== undefined)
    return refuse('dayOfWeek', 'dayOfWeek: only weekly schedules use a weekday');
  if (body.dayOfMonth === undefined)
    return refuse('dayOfMonth', 'dayOfMonth: choose a day of the month from 1 to 31');
  return {
    cadence: body.cadence,
    atTime: body.atTime,
    dayOfWeek: null,
    dayOfMonth: body.dayOfMonth,
    zone: body.zone,
    recipientIds: body.recipientIds,
    enabled: body.enabled,
  };
}
