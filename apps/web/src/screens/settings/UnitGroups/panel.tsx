// One group beside the list, as a widget is edited: its name in the head, deletion under the ⋯,
// and its members as one setting row. A group not made yet is the same panel, kept on Add.

import { useState } from 'react';
import type { UnitGroup, UnitGroupPatch } from '@/api';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, TitleInput } from '@/components/ui/panel';
import { MenuRow, Options, RowGroup } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export function GroupPanel({
  group,
  units,
  mayWrite,
  busy = false,
  onClose,
  onUpdate,
  onDelete,
  onCreate,
}: {
  group: Pick<UnitGroup, 'name' | 'unitIds'>;
  units: { id: string; name: string }[];
  mayWrite: boolean;
  /** A write is in flight: Add waits for it, or a second click would make a second group. */
  busy?: boolean;
  onClose: () => void;
  onUpdate: (patch: UnitGroupPatch) => Promise<unknown>;
  onDelete: () => Promise<void>;
  /** Given for a group not made yet: nothing is kept until Add. */
  onCreate?: (group: { name: string; unitIds: string[] }) => void;
}) {
  const fresh = onCreate !== undefined;
  const [name, setName] = useState(group.name);
  // Ticks land here first: each write reloads the list, and a tick read off the list before that
  // reload arrives would undo the one before it.
  const [members, setMembers] = useState(group.unitIds);
  const [dropping, setDropping] = useState(false);
  const rename = () => {
    const next = name.trim();
    if (fresh) return;
    if (next && next !== group.name) void onUpdate({ name: next });
    else setName(group.name);
  };
  const toggle = (id: string) => {
    const next = units
      .filter((u) => (u.id === id ? !members.includes(id) : members.includes(u.id)))
      .map((u) => u.id);
    setMembers(next);
    if (!fresh) void onUpdate({ unitIds: next });
  };
  const names = units.filter((u) => members.includes(u.id)).map((u) => u.name);

  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={name}
            placeholder={m.settings_button_new_group()}
            autoFocus={fresh}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(group.name);
            }}
          />
        ) : (
          group.name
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
              disabled={busy || !name.trim()}
              onClick={() => onCreate({ name: name.trim(), unitIds: members })}
            >
              {m.common_button_add()}
            </Button>
          </div>
        ) : null
      }
      menu={mayWrite && !fresh ? <MoreMenu items={[deleteItem(() => setDropping(true))]} /> : null}
    >
      <RowGroup title={m.settings_table_members()}>
        <MenuRow
          icon={VehicleFront}
          label={m.common_term_units()}
          disabled={!mayWrite}
          value={names.length === 0 ? m.common_badge_none() : names.join(', ')}
        >
          {() => (
            <Options
              options={units.map((u) => ({
                value: u.id,
                label: u.name,
                icon: <UnitVehicle id={u.id} size={16} />,
              }))}
              on={(id) => members.includes(id)}
              onPick={toggle}
            />
          )}
        </MenuRow>
      </RowGroup>
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => void onDelete()}
        title={m.common_dialog_delete_name({ name: group.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}
