// One shared unit-group pick, then the whole group follows this template in one atomic write.

import type { SensorTemplate, SensorTemplateGroupApplied } from '@routly/contract';
import { useState } from 'react';
import { api, say, useSend } from '@/api';
import { UnitsField } from '@/components/domain/UnitsField';
import type { UnitsPick } from '@/components/domain/unitPick';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { SectionRows } from '@/components/ui/setting-rows';
import { useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';

const EMPTY: UnitsPick = { unitIds: [], groupIds: [] };

export function ApplyToGroup({
  template,
  onApplied,
  onClose,
}: {
  template: SensorTemplate;
  /** The group follows it now: the list's count of units is old. */
  onApplied: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState<UnitsPick>(EMPTY);
  const { send, busy, error } = useSend();
  const { groups, error: groupsError, reload } = useUnitGroups();
  const group = groups?.find((one) => one.id === value.groupIds[0]);

  const apply = async () => {
    if (!group) return;
    const done = await send(() =>
      api.post<SensorTemplateGroupApplied>(`/sensor-templates/${template.id}/apply`, {
        groupId: group.id,
      }),
    );
    if (done) {
      say(m.settings_receipt_template_group_applied({ count: done.units, group: group.name }));
      onApplied();
      onClose();
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={m.settings_dialog_apply_template_group_title({ template: template.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {m.common_button_cancel()}
          </Button>
          <Button disabled={!group || busy} onClick={() => void apply()}>
            {busy ? m.common_badge_working() : m.settings_button_apply_template_group()}
          </Button>
        </>
      }
    >
      <Problem error={error} />
      <SectionRows>
        <UnitsField
          units={[]}
          groups={groups ?? []}
          value={value}
          onChange={setValue}
          oneGroup
          groupsError={groupsError}
          onRetryGroups={reload}
        />
      </SectionRows>
    </Modal>
  );
}
