import type { QuietHours } from '@fleetsight/contract';
import { Moon } from '@/components/icons';
import { Row, Switch } from '@/components/ui/field';
import { TimeField } from '@/components/ui/field/date';
import { MenuRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

/// What a first switch-on offers: a night, in the zone this browser is in.
const NIGHT = (): QuietHours => ({
  from: '22:00',
  to: '07:00',
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  letCritical: true,
});

export function QuietRow({
  quiet,
  onChange,
}: {
  quiet: QuietHours | null;
  onChange: (next: QuietHours | null) => void;
}) {
  return (
    <MenuRow
      icon={Moon}
      label={m.settings_field_quiet_hours()}
      value={quiet ? `${quiet.from}–${quiet.to}` : m.common_badge_off()}
      className="grid w-80 gap-3 p-3"
      look="editor"
    >
      {() => (
        <>
          <Switch
            checked={quiet !== null}
            onChange={(on) => onChange(on ? NIGHT() : null)}
            label={m.settings_field_quiet_hours()}
            hint={m.settings_text_quiet_hours_hint()}
          />
          {quiet ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Row label={m.settings_field_quiet_from()}>
                  <TimeField
                    value={quiet.from}
                    onChange={(e) => onChange({ ...quiet, from: e.currentTarget.value })}
                  />
                </Row>
                <Row label={m.settings_field_quiet_to()}>
                  <TimeField
                    value={quiet.to}
                    onChange={(e) => onChange({ ...quiet, to: e.currentTarget.value })}
                  />
                </Row>
              </div>
              <Switch
                checked={quiet.letCritical}
                onChange={(letCritical) => onChange({ ...quiet, letCritical })}
                label={m.settings_field_let_critical()}
                hint={m.settings_text_let_critical_hint()}
              />
              <p className="text-label text-muted-foreground">
                {m.settings_text_quiet_zone({ zone: quiet.zone })}
              </p>
            </>
          ) : null}
        </>
      )}
    </MenuRow>
  );
}
