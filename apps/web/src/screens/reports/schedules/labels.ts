import type { ReportRunStatus, ReportScheduleCadence, ReportScheduleRun, User } from '@/api';
import { m } from '@/paraglide/messages.js';

export function wallClock(wall: string | null, zone?: string, locale = 'en-GB'): string {
  if (!wall) return m.report_schedule_text_not_scheduled();
  const [day, time] = wall.split('T');
  if (!day || !time) return `${wall} (${zone})`;
  const formatted = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
  return `${formatted}, ${time} (${zone})`;
}
export function cadenceText(cadence: ReportScheduleCadence): string {
  return cadence === 'daily'
    ? m.report_schedule_term_daily()
    : cadence === 'weekly'
      ? m.report_schedule_term_weekly()
      : m.report_schedule_term_monthly();
}
/** ISO weekdays are Monday 1 through Sunday 7, like the schedule contract. */
export function weekdayLabels(locale: string): string[] {
  return Array.from({ length: 7 }, (_, day) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
      Date.UTC(2024, 0, day + 1),
    ),
  );
}
export function weekdayText(day: number, locale = 'en'): string {
  return weekdayLabels(locale)[day - 1] ?? m.report_schedule_badge_person_unavailable();
}

export function runStateTone(state: ReportRunStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  return state === 'sent'
    ? 'success'
    : state === 'partial'
      ? 'warning'
      : state === 'failed'
        ? 'danger'
        : 'neutral';
}
export function runStateText(state: ReportRunStatus): string {
  return state === 'sent'
    ? m.report_schedule_badge_sent()
    : state === 'partial'
      ? m.report_schedule_badge_partial()
      : state === 'failed'
        ? m.report_schedule_badge_failed()
        : m.report_schedule_badge_delivering();
}
export function recipientOutcomeText(recipient: ReportScheduleRun['recipients'][number]): string {
  if (recipient.status === 'sent') return m.report_schedule_badge_sent();
  if (recipient.status === 'pending') return m.report_schedule_badge_pending();
  if (recipient.status === 'skipped') return m.report_schedule_badge_not_delivered();
  if (recipient.role === null) return m.report_schedule_badge_person_unavailable();
  if (!recipient.email) return m.report_schedule_badge_no_mail();
  if (recipient.error?.toLowerCase().includes('address'))
    return m.report_schedule_badge_invalid_address();
  return m.report_schedule_badge_delivery_failed();
}
/** The error is recorded per recipient; the other cases are semantic, not fabricated mail errors. */
export function recipientError(recipient: ReportScheduleRun['recipients'][number]): string | null {
  if (recipient.error) return recipient.error;
  if (recipient.outcome?.detail) return recipient.outcome.detail;
  if (recipient.outcome) return m.report_schedule_tip_smtp_accepted();
  if (!recipient.providerAttempted) return m.report_schedule_tip_not_attempted();
  return null;
}
export function personText(person: Pick<User, 'id' | 'name' | 'email'>): string {
  return `${person.name} (${person.email || m.report_schedule_badge_no_mail()})`;
}
