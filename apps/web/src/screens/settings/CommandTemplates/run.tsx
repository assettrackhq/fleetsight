import type { CommandTemplateRun } from '@routly/contract';
import { useState } from 'react';
import type { UnitGroups, Units } from '@/api';
import { ApiError, api, say, useLoad } from '@/api';
import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/field/row';
import { Select } from '@/components/ui/field/select';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function RunTemplate({
  id,
  unitId: fixedUnit = '',
  revision,
  onClose,
  onRun,
}: {
  id: string;
  unitId?: string;
  revision: number;
  onClose: () => void;
  onRun: (run: CommandTemplateRun) => void;
}) {
  const { data: units, error: unitError } = useLoad<Units>(fixedUnit ? null : '/vehicles');
  const { data: groups, error: groupError } = useLoad<UnitGroups>(
    fixedUnit ? null : '/unit-groups',
  );
  const [kind, setKind] = useState<'unit' | 'group'>('unit');
  const [unitId, setUnitId] = useState(fixedUnit);
  const [groupId, setGroupId] = useState('');
  const [targetRevision] = useState(revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const members = units?.vehicles ?? [];
  const choices = groups?.groups ?? [];
  const value = kind === 'unit' ? unitId : groupId;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const run = await api.post<CommandTemplateRun>(`/commands/templates/${id}/run`, {
        revision: targetRevision,
        ...(kind === 'unit' ? { kind, unitId } : { kind, groupId }),
      });
      say(m.settings_command_receipt_run());
      onRun(run);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : m.settings_command_error_run());
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={m.settings_command_dialog_run_title()}
      hint={m.settings_command_run_tip()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button
            variant="primary"
            disabled={!value || busy}
            onClick={go}
            aria-label={m.settings_command_button_run()}
            title={m.settings_command_button_run()}
          >
            {m.settings_command_button_run()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Problem error={unitError || groupError || error} />
        {fixedUnit ? null : (
          <>
            <Row label={m.settings_command_select_target()}>
              <Select
                value={kind}
                onChange={(e) => setKind(e.currentTarget.value as 'unit' | 'group')}
              >
                <option value="unit">{m.settings_command_select_unit()}</option>
                <option value="group">{m.settings_command_select_group()}</option>
              </Select>
            </Row>
            <Row
              label={
                kind === 'unit'
                  ? m.settings_command_select_unit()
                  : m.settings_command_select_group()
              }
            >
              <Select
                value={value}
                onChange={(e) =>
                  kind === 'unit'
                    ? setUnitId(e.currentTarget.value)
                    : setGroupId(e.currentTarget.value)
                }
              >
                <option value="">{m.settings_command_select_target()}</option>
                {kind === 'unit'
                  ? members.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                        {u.model ? ` · ${u.model}` : ''}
                      </option>
                    ))
                  : choices.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
              </Select>
            </Row>
          </>
        )}
      </div>
    </Modal>
  );
}
