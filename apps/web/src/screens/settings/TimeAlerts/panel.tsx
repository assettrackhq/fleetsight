import { useId, useState } from 'react';
import type { People, Settings, TimeAlert, TimeAlertBody } from '@/api';
import { api, useSend } from '@/api';
import { CalendarDays, Clock, Power, Tag } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import {
  InputRow,
  RowGroup,
  RowSection,
  SectionRows,
  SwitchRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { dayLabel } from './labels';

const empty: TimeAlertBody = {
  name: '',
  wallTime: '09:00',
  days: [1, 2, 3, 4, 5],
  subject: '',
  body: '',
  recipientIds: [],
  enabled: true,
};
const bodyOf = (a: TimeAlert): TimeAlertBody => ({
  name: a.name,
  wallTime: a.wallTime,
  days: [...a.days],
  subject: a.subject,
  body: a.body,
  recipientIds: [...a.recipientIds],
  enabled: a.enabled,
});

export function TimeAlertPanel({
  alert,
  people,
  settings,
  mayWrite,
  onSaved,
  onClose,
}: {
  alert: TimeAlert | null;
  people: People['users'];
  settings: Settings | null;
  mayWrite: boolean;
  onSaved: (saved: TimeAlert) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TimeAlertBody>(() => (alert ? bodyOf(alert) : empty));
  const { send, busy, error } = useSend();
  const [recipientError, setRecipientError] = useState('');
  const zone = alert?.zone ?? settings?.timezone;
  const zoneText = zone ?? m.timealerts_field_zone_loading();
  const subjectId = useId();
  const bodyId = useId();
  const off = !mayWrite || busy;
  const change = (part: Partial<TimeAlertBody>) => setDraft((old) => ({ ...old, ...part }));
  const save = async () => {
    if (!draft.recipientIds.length) {
      setRecipientError(m.timealerts_error_recipients());
      return;
    }
    setRecipientError('');
    const done = await send(() =>
      alert
        ? api.put<TimeAlert>(`/time-alerts/${alert.id}`, draft)
        : api.post<TimeAlert>('/time-alerts', draft),
    );
    if (done) onSaved(done);
  };
  const title = alert?.name || m.timealerts_title_new();
  return (
    <Panel
      flat
      title={title}
      foldable={false}
      expandable={false}
      onBack={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          {mayWrite ? (
            <Button variant="accent" disabled={off} onClick={save}>
              {m.common_button_save()}
            </Button>
          ) : null}
        </div>
      }
    >
      <RowSection title={m.timealerts_panel_schedule()}>
        <InputRow
          icon={Tag}
          label={m.common_term_name()}
          value={draft.name}
          maxLength={120}
          required
          disabled={off}
          onChange={(e) => change({ name: e.currentTarget.value })}
        />
        <div className="grid min-w-0">
          <InputRow
            icon={Clock}
            label={m.timealerts_field_wall_time()}
            type="time"
            value={draft.wallTime}
            required
            disabled={off}
            onChange={(e) => change({ wallTime: e.currentTarget.value })}
          />
          <p className="min-w-0 px-4 pb-3 text-small text-muted-foreground">
            {m.timealerts_text_repeat()}
          </p>
        </div>
        <ValueRow icon={CalendarDays} label={m.timealerts_field_zone()} value={zoneText} />
        <fieldset className="grid gap-2 px-4 py-3">
          <legend className="text-label">{m.timealerts_field_weekdays()}</legend>
          <span className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5, 6, 7].map((day) => (
              <Button
                key={day}
                size="sm"
                type="button"
                aria-pressed={draft.days.includes(day)}
                variant={draft.days.includes(day) ? 'accent' : 'outline'}
                disabled={off}
                onClick={() =>
                  change({
                    days: draft.days.includes(day)
                      ? draft.days.filter((one) => one !== day)
                      : [...draft.days, day].sort((a, b) => a - b),
                  })
                }
              >
                {dayLabel(day)}
              </Button>
            ))}
          </span>
        </fieldset>
        <p className="px-4 pb-3 text-label text-muted-foreground">
          {m.timealerts_text_zone({ zone: zoneText })}
        </p>
      </RowSection>
      <RowSection
        title={m.timealerts_field_recipients()}
        titleClassName="whitespace-normal break-words"
      >
        <div className="grid gap-1 px-4 py-2">
          {people.map((one) => (
            <label
              key={one.id}
              className="flex min-h-control flex-wrap items-center gap-2 text-body"
            >
              <input
                type="checkbox"
                checked={draft.recipientIds.includes(one.id)}
                disabled={off || !one.email}
                onChange={() =>
                  change({
                    recipientIds: draft.recipientIds.includes(one.id)
                      ? draft.recipientIds.filter((id) => id !== one.id)
                      : [...draft.recipientIds, one.id],
                  })
                }
              />
              <span>{one.name}</span>
              <span className="text-label text-muted-foreground">{one.email}</span>
              {!one.email ? (
                <span className="text-label text-danger">{m.timealerts_badge_missing_mail()}</span>
              ) : null}
            </label>
          ))}
          <span className="text-label text-muted-foreground">
            {draft.recipientIds.length === 0
              ? m.timealerts_text_no_recipients()
              : m.timealerts_text_recipient_count({ count: draft.recipientIds.length })}
          </span>
        </div>
        <Problem error={recipientError} />
      </RowSection>
      <SectionRows>
        <SwitchRow
          icon={Power}
          label={m.timealerts_field_enabled()}
          checked={draft.enabled}
          disabled={off}
          onChange={(enabled) => change({ enabled })}
        />
      </SectionRows>
      <RowGroup title={m.timealerts_panel_letter()}>
        <label className="grid gap-1" htmlFor={subjectId}>
          <span>{m.timealerts_field_subject()}</span>
          <Input
            id={subjectId}
            value={draft.subject}
            required
            maxLength={200}
            disabled={off}
            onChange={(e) => change({ subject: e.currentTarget.value })}
          />
        </label>
        <label className="grid gap-1" htmlFor={bodyId}>
          <span>{m.timealerts_field_body()}</span>
          <Textarea
            id={bodyId}
            value={draft.body}
            required
            maxLength={4000}
            disabled={off}
            onChange={(e) => change({ body: e.currentTarget.value })}
          />
        </label>
        <p className="text-body text-muted-foreground">{m.timealerts_text_fixed()}</p>
        <p className="text-body text-muted-foreground">{m.timealerts_text_snapshot()}</p>
      </RowGroup>
      <Problem error={error} />
      {!mayWrite ? (
        <p className="text-body text-muted-foreground">{m.timealerts_text_always_owner()}</p>
      ) : null}
      <span className="sr-only">{m.timealerts_button_read_only()}</span>
    </Panel>
  );
}
