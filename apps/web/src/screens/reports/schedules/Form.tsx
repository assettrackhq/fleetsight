import { useState } from 'react';
import type { ReportSchedule, ReportScheduleBody, User } from '@/api';
import { CalendarDays, Clock, Power, Tag } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import {
  InputRow,
  PickManyRow,
  PickRow,
  RowSection,
  SectionRows,
  SwitchRow,
} from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { weekdayLabels } from './labels';

type Draft = Pick<
  ReportSchedule,
  'cadence' | 'atTime' | 'dayOfWeek' | 'dayOfMonth' | 'recipientIds' | 'enabled'
>;

export function ReportScheduleForm({
  schedule,
  people,
  zone,
  mailReady,
  mayWrite,
  busy,
  error,
  onSave,
}: {
  schedule: Draft | null;
  people: readonly User[];
  zone: string | undefined;
  mailReady: boolean;
  mayWrite: boolean;
  busy: boolean;
  error: string | null;
  onSave: (input: ReportScheduleBody) => Promise<boolean>;
}) {
  const [cadence, setCadence] = useState(schedule?.cadence ?? 'daily');
  const [atTime, setAtTime] = useState(schedule?.atTime ?? '09:00');
  const [dayOfWeek, setDayOfWeek] = useState(schedule?.dayOfWeek ?? 1);
  const [dayOfMonth, setDayOfMonth] = useState(schedule?.dayOfMonth ?? 1);
  const [recipientIds, setRecipientIds] = useState<string[]>(schedule?.recipientIds ?? []);
  const [enabled, setEnabled] = useState(schedule?.enabled ?? true);
  const off = !mayWrite || busy;
  const ready = Boolean(zone) && (mailReady || !enabled);
  const eligible = new Set(people.filter((one) => Boolean(one.email)).map((one) => one.id));
  const valid =
    recipientIds.length > 0 && recipientIds.every((id) => eligible.has(id)) && atTime.length === 5;
  const disabled = off || !ready || (enabled && !valid);

  async function submit() {
    if (disabled || !zone) return;
    await onSave({
      cadence,
      atTime,
      ...(cadence === 'weekly' ? { dayOfWeek } : {}),
      ...(cadence === 'monthly' ? { dayOfMonth } : {}),
      zone,
      recipientIds,
      enabled,
    });
  }
  return (
    <div className="space-y-3">
      <RowSection title={m.report_schedule_title_schedule()}>
        <p className="px-4 text-body text-muted-foreground">
          {m.report_schedule_tip_schedule_description()}
        </p>
        <PickRow
          icon={CalendarDays}
          label={m.report_schedule_field_cadence()}
          value={cadence}
          disabled={off}
          onChange={(one) => setCadence(one as typeof cadence)}
          options={[
            { value: 'daily', label: m.report_schedule_term_daily() },
            { value: 'weekly', label: m.report_schedule_term_weekly() },
            { value: 'monthly', label: m.report_schedule_term_monthly() },
          ]}
        />
        <InputRow
          icon={Clock}
          label={m.report_schedule_field_time()}
          type="time"
          value={atTime}
          onChange={(event) => setAtTime(event.currentTarget.value)}
          disabled={off}
          required
        />
        {cadence === 'weekly' ? (
          <PickRow
            icon={CalendarDays}
            label={m.report_schedule_field_weekday()}
            value={String(dayOfWeek)}
            disabled={off}
            onChange={(one) => setDayOfWeek(Number(one))}
            options={weekdayLabels('en').map((label, day) => ({
              value: String(day + 1),
              label: m.report_schedule_text_weekday({ day: label }),
            }))}
          />
        ) : null}
        {cadence === 'monthly' ? (
          <PickRow
            icon={CalendarDays}
            label={m.report_schedule_field_monthday()}
            value={String(dayOfMonth)}
            disabled={off}
            onChange={(one) => setDayOfMonth(Number(one))}
            options={Array.from({ length: 31 }, (_, day) => ({
              value: String(day + 1),
              label: m.report_schedule_text_monthday({ day: day + 1 }),
            }))}
          />
        ) : null}
        <InputRow
          icon={CalendarDays}
          label={m.report_schedule_field_time_zone()}
          value={zone ?? ''}
          readOnly
          disabled={off}
        />
        <p className="px-4 text-label text-muted-foreground">
          {m.report_schedule_tip_organization_zone()}
        </p>
      </RowSection>
      <RowSection title={m.report_schedule_field_recipients()}>
        <PickManyRow
          icon={Tag}
          label={m.report_schedule_field_recipients()}
          options={people
            .filter((one) => eligible.has(one.id))
            .map((one) => ({ value: one.id, label: `${one.name} · ${one.email}` }))}
          value={recipientIds}
          disabled={off}
          emptyLabel={m.report_schedule_text_none_selected()}
          onChange={setRecipientIds}
        />
        {enabled && !valid ? (
          <Problem error={m.report_schedule_error_recipients_incomplete()} />
        ) : null}
        <p className="px-4 text-label text-muted-foreground">
          {m.report_schedule_tip_recipients()}
        </p>
      </RowSection>
      <SectionRows>
        <SwitchRow
          icon={Power}
          label={m.report_schedule_field_enabled()}
          checked={enabled}
          disabled={off}
          onChange={setEnabled}
        />
      </SectionRows>
      <p className="text-label text-muted-foreground">{m.report_schedule_tip_enabled()}</p>
      <p className="text-label text-muted-foreground">{m.report_schedule_tip_wall_clock()}</p>
      {!mayWrite ? (
        <p className="text-label text-muted-foreground">{m.report_schedule_tip_read_only()}</p>
      ) : null}
      {enabled && !mailReady ? (
        <Problem error={m.report_schedule_error_mail_configuration()} />
      ) : null}
      <Problem error={error} />
      {mayWrite ? (
        <Button variant="accent" icon={<Tag />} disabled={disabled} onClick={submit}>
          {m.report_schedule_button_save_schedule()}
        </Button>
      ) : null}
    </div>
  );
}
