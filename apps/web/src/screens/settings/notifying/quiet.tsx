import type { QuietHours } from '@routly/contract';
import { useState } from 'react';
import { Moon } from '@/components/icons';
import { Row, Switch } from '@/components/ui/field';
import { TimeField } from '@/components/ui/field/date';
import { DialogRow, EditDialog } from '@/components/ui/setting-rows';
import { timeZone } from '@/format';
import { m } from '@/paraglide/messages.js';

/// What a first switch-on offers: a night, in the reader's zone.
export const nightHours = (): QuietHours => ({
  from: '22:00',
  to: '07:00',
  zone: timeZone(),
  letCritical: true,
});

function QuietDialog({
  quiet,
  onSave,
  close,
}: {
  quiet: QuietHours | null;
  onSave: (next: QuietHours | null) => Promise<void>;
  close: () => void;
}) {
  const [draft, setDraft] = useState<QuietHours | null>(quiet);
  const changed = JSON.stringify(draft) !== JSON.stringify(quiet);
  const valid = draft === null || (draft.from !== '' && draft.to !== '');
  return (
    <EditDialog
      title={m.settings_field_quiet_hours()}
      onClose={close}
      ready={changed && valid}
      onSave={() => onSave(draft)}
    >
      <Switch
        checked={draft !== null}
        onChange={(on) => setDraft(on ? nightHours() : null)}
        label={m.settings_field_quiet_hours()}
        hint={m.settings_text_quiet_hours_hint()}
      />
      {draft ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Row label={m.settings_field_quiet_from()}>
              <TimeField
                value={draft.from}
                onChange={(e) => setDraft({ ...draft, from: e.currentTarget.value })}
              />
            </Row>
            <Row label={m.settings_field_quiet_to()}>
              <TimeField
                value={draft.to}
                onChange={(e) => setDraft({ ...draft, to: e.currentTarget.value })}
              />
            </Row>
          </div>
          <Switch
            checked={draft.letCritical}
            onChange={(letCritical) => setDraft({ ...draft, letCritical })}
            label={m.settings_field_let_critical()}
            hint={m.settings_text_let_critical_hint()}
          />
          <p className="text-label text-muted-foreground">
            {m.settings_text_quiet_zone({ zone: draft.zone })}
          </p>
        </>
      ) : null}
    </EditDialog>
  );
}

export function QuietRow({
  quiet,
  onSave,
}: {
  quiet: QuietHours | null;
  onSave: (next: QuietHours | null) => Promise<void>;
}) {
  return (
    <DialogRow
      icon={Moon}
      label={m.settings_field_quiet_hours()}
      value={quiet ? `${quiet.from}–${quiet.to}` : m.common_badge_off()}
    >
      {(close) => <QuietDialog quiet={quiet} onSave={onSave} close={close} />}
    </DialogRow>
  );
}
