// One shared unit-group pick, then the whole group follows this template in one atomic write.

import type {
  SensorTemplate,
  SensorTemplateGroupApplied,
  SensorTemplateGroupLoss,
} from '@routly/contract';
import { useEffect, useState } from 'react';
import { api, say, useSend } from '@/api';
import { UnitsField } from '@/components/domain/UnitsField';
import type { UnitsPick } from '@/components/domain/unitPick';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem, RetryProblem } from '@/components/ui/notice';
import { SectionRows } from '@/components/ui/setting-rows';
import { useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';

const EMPTY: UnitsPick = { unitIds: [], groupIds: [] };
const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

type Check = { groupId: string; loss: SensorTemplateGroupLoss | null; error: string | null };

/**
 * What the picked group would lose. Not `useLoad`, which shows an earlier answer while it asks
 * again: the button must wait for this one.
 */
function useLoss(templateId: string, groupId: string | undefined) {
  const [check, setCheck] = useState<Check | null>(null);
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies(tries): asks again on a retry.
  useEffect(() => {
    setCheck(null);
    if (!groupId) return;
    let left = false;
    const done = (loss: Check['loss'], error: string | null) => {
      if (!left) setCheck({ groupId, loss, error });
    };
    api
      .get<SensorTemplateGroupLoss>(`/sensor-templates/${templateId}/apply?groupId=${groupId}`)
      .then((loss) => done(loss, null))
      .catch((failed: Error) => done(null, failed.message));
    return () => {
      left = true;
    };
  }, [templateId, groupId, tries]);
  const now = check?.groupId === groupId ? check : null;
  return {
    loss: now?.loss ?? null,
    error: now?.error ?? null,
    retry: () => setTries((n) => n + 1),
  };
}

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

  const check = useLoss(template.id, group?.id);
  const removed = check.loss?.removed ?? [];

  const apply = async () => {
    if (!group || !check.loss) return;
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
          <Button disabled={!check.loss || busy} onClick={() => void apply()}>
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
      <RetryProblem error={check.error} onRetry={check.retry} />
      {removed.length > 0 ? (
        <p className="text-body text-muted-foreground">
          {m.unit_dialog_template_removes({
            names: LIST.format(
              removed.map((s) => m.settings_text_sensor_on_units({ name: s.name, count: s.units })),
            ),
          })}
        </p>
      ) : null}
    </Modal>
  );
}
