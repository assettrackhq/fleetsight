// One unit beside the list, as a group is: its name in the head, removing it and its own page under
// the ⋯, every other setting a row kept the moment it changes.

import { useState } from 'react';
import type { Unit, UnitPatch } from '@/api';
import { UnitRows } from '@/components/domain/UnitRows';
import { SquareArrowOutUpRight as ExternalLink } from '@/components/icons';
import { useGo } from '@/components/nav';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Panel, TitleInput } from '@/components/ui/panel';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';

export function UnitPanel({
  unit,
  groups,
  mayWrite,
  onClose,
  onUpdate,
  onRemove,
}: {
  unit: Unit;
  /** The names of the groups it is in. */
  groups: string[];
  mayWrite: boolean;
  onClose: () => void;
  onUpdate: (patch: UnitPatch) => void;
  onRemove: () => void;
}) {
  const navigate = useGo();
  const [name, setName] = useState(unit.name);
  const rename = () => {
    const next = name.trim();
    if (next && next !== unit.name) onUpdate({ name: next });
    else setName(unit.name);
  };
  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(unit.name);
            }}
          />
        ) : (
          unit.name
        )
      }
      foldable={false}
      onClose={onClose}
      menu={
        <MoreMenu
          items={[
            {
              label: m.common_button_open_unit_page(),
              icon: <ExternalLink />,
              onSelect: () => {
                rememberReturn();
                navigate(`/units/${unit.id}`);
              },
            },
            ...(mayWrite ? [deleteItem(onRemove, m.common_button_remove())] : []),
          ]}
        />
      }
    >
      <UnitRows unit={unit} groups={groups} mayWrite={mayWrite} onUpdate={onUpdate} />
    </Panel>
  );
}
