import { describe, expect, it } from 'vitest';
import type { ReportScheduleRun } from '@/api';
import { m } from '@/paraglide/messages.js';
import {
  recipientError,
  recipientOutcomeText,
  runStateText,
  runStateTone,
  wallClock,
} from './labels';

describe('report schedule history labels', () => {
  it('distinguishes SMTP acceptance, failures and skipped recipients', () => {
    expect(
      recipientOutcomeText({ status: 'sent' } as ReportScheduleRun['recipients'][number]),
    ).toBe(m.report_schedule_badge_sent());
    expect(
      recipientOutcomeText({
        status: 'failed',
        email: 'ada@example.com',
        role: 'owner',
      } as ReportScheduleRun['recipients'][number]),
    ).toBe(m.report_schedule_badge_delivery_failed());
    expect(
      recipientOutcomeText({
        status: 'skipped',
        email: 'ada@example.com',
        role: 'viewer',
      } as ReportScheduleRun['recipients'][number]),
    ).toBe(m.report_schedule_badge_not_delivered());
    expect(
      recipientError({
        status: 'sent',
        outcome: { sent: true, attempted: true },
      } as ReportScheduleRun['recipients'][number]),
    ).toBe(m.report_schedule_tip_smtp_accepted());
  });
  it('names partial and failed states and renders exact wall-clock fields', () => {
    expect(runStateText('partial')).toBe(m.report_schedule_badge_partial());
    expect(runStateText('failed')).toBe(m.report_schedule_badge_failed());
    expect(runStateTone('failed')).toBe('danger');
    expect(wallClock('2026-06-08T08:30', 'Europe/Berlin')).toBe(
      '8 Jun 2026, 08:30 (Europe/Berlin)',
    );
    expect(wallClock(null, 'UTC')).toBe(m.report_schedule_text_not_scheduled());
  });
});
