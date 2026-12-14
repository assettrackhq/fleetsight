// One sensor beside the list, as a group is: its name in the head, deletion under the ⋯. A sensor
// not made yet is the same panel, kept on Add. A system sensor, or a role that may not write, reads.

import type { SensorBody, SensorDef, SensorPatch } from '@fleetsight-core/contract';
import { useState } from 'react';
import { sensorGlyph } from '@/components/domain/sensors/look';
import { Button } from '@/components/ui/button';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, TitleInput } from '@/components/ui/panel';
import { RowGroup, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { TYPE_WORD } from './words';

export function SensorPanel({
  sensor,
  mayWrite,
  busy = false,
  onClose,
  onPatch,
  onDelete,
  onCreate,
}: {
  sensor: SensorDef | SensorBody;
  mayWrite: boolean;
  /** A write is in flight: Add waits for it, or a second click would make a second sensor. */
  busy?: boolean;
  onClose: () => void;
  onPatch: (patch: SensorPatch) => void;
  onDelete: () => void;
  /** Given for a sensor not made yet: nothing is kept until Add. */
  onCreate?: (sensor: SensorBody) => void;
}) {
  const fresh = onCreate !== undefined;
  const editable = mayWrite && sensor.type !== 'system';
  const [name, setName] = useState(sensor.name);
  const [dropping, setDropping] = useState(false);
  const rename = () => {
    const next = name.trim();
    if (fresh) return;
    if (next && next !== sensor.name) onPatch({ name: next });
    else setName(sensor.name);
  };
  const draft = { ...(sensor as SensorBody), name: name.trim() };

  return (
    <Panel
      title={
        editable ? (
          <TitleInput
            value={name}
            placeholder={m.unit_title_new_sensor()}
            autoFocus={fresh}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(sensor.name);
            }}
          />
        ) : (
          sensor.name
        )
      }
      foldable={false}
      onClose={onClose}
      footer={
        onCreate ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            <Button
              variant="accent"
              disabled={busy || !draft.name || !draft.formula.trim()}
              onClick={() => onCreate(draft)}
            >
              {m.common_button_add()}
            </Button>
          </div>
        ) : null
      }
      menu={editable && !fresh ? <MoreMenu items={[deleteItem(() => setDropping(true))]} /> : null}
    >
      <RowGroup title={m.common_term_sensor()}>
        <ValueRow
          icon={sensorGlyph(sensor.icon ?? 'dot')}
          label={m.common_term_type()}
          value={TYPE_WORD[sensor.type]()}
        />
      </RowGroup>
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={onDelete}
        title={m.common_dialog_delete_name({ name: sensor.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}
