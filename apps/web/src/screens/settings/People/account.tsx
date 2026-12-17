// The signed-in person's own account: their password and two-step, one row each.

import type { User } from '@/api';
import { Ban, KeyRound, ShieldCheck } from '@/components/icons';
import { ActionRow, RowSection, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export function AccountCard({
  mine,
  busy,
  setChanging,
  startTwoStep,
  setTurningOff,
}: {
  mine: User | undefined;
  busy: boolean;
  setChanging: (open: boolean) => void;
  startTwoStep: () => void;
  setTurningOff: (off: boolean) => void;
}) {
  // There is no QR picture: a QR library is a dependency this console does not take on.
  return (
    <RowSection title={m.settings_panel_your_account()}>
      <ActionRow
        icon={KeyRound}
        label={m.common_term_password()}
        value={m.settings_button_change()}
        onClick={() => setChanging(true)}
      />
      {mine?.twoFactor ? (
        <>
          <ValueRow
            icon={ShieldCheck}
            label={m.settings_field_two_step()}
            value={m.common_badge_on()}
          />
          <ActionRow
            icon={Ban}
            label={m.settings_button_turn_two_step_off()}
            danger
            disabled={busy}
            onClick={() => setTurningOff(true)}
          />
        </>
      ) : (
        <ActionRow
          icon={ShieldCheck}
          label={m.settings_field_two_step()}
          value={mine ? m.common_badge_off() : ''}
          disabled={busy || !mine}
          onClick={startTwoStep}
        />
      )}
    </RowSection>
  );
}
