// One unit beside the list, as a group is: its name in the head, removing it and its own page under
// the ⋯, every other setting a row kept the moment it changes.

import { isDeviceProtocol } from '@routly/contract';
import { useEffect, useState } from 'react';
import type { Settings, Unit, UnitPatch } from '@/api';
import { UnitRows } from '@/components/domain/UnitRows';
import { SquareArrowOutUpRight as ExternalLink } from '@/components/icons';
import { useGo } from '@/components/nav';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Panel, TitleInput } from '@/components/ui/panel';
import { RowGroup } from '@/components/ui/setting-rows';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { DialRows } from './connect';
import { protocolMismatch } from './protocol-step';

export function UnitPanel({
  unit,
  groups,
  mayWrite,
  locked,
  camera,
  onClose,
  onUpdate,
  onSave,
  onRemove,
}: {
  unit: Unit;
  /** The names of the groups it is in. */
  groups: string[];
  mayWrite: boolean;
  /** The install's provider adds units: the device ID and type stay as they are. */
  locked: boolean;
  /** Where devices dial, shown until this one is heard; null while settings load. */
  camera: Settings['camera'] | null;
  onClose: () => void;
  /** A picker's or title's change: a refusal stays on the page's error line. */
  onUpdate: (patch: UnitPatch) => Promise<boolean>;
  /** A dialog's change: a rejection reaches the dialog that took the edit. */
  onSave: (patch: UnitPatch) => Promise<unknown>;
  onRemove: () => void;
}) {
  const navigate = useGo();
  const [name, setName] = useState(unit.name);
  useEffect(() => setName(unit.name), [unit.name]);
  const rename = async () => {
    const next = name.trim();
    if (!next || next === unit.name) return setName(unit.name);
    setName(next);
    const kept = await onUpdate({ name: next });
    if (kept !== true) setName(unit.name);
  };
  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={() => void rename()}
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
      {camera && !unit.lastSeenAt ? (
        <RowGroup title={m.settings_panel_dials_into()}>
          <p className="px-2 text-label text-muted-foreground">{m.settings_text_dial_hint()}</p>
          <DialRows camera={camera} protocols={[dialled(unit.expectedProtocol ?? unit.protocol)]} />
        </RowGroup>
      ) : null}
      {protocolMismatch(unit) ? (
        <p className="px-2 text-body text-warning">{protocolMismatch(unit)}</p>
      ) : null}
      <UnitRows
        unit={unit}
        groups={groups}
        mayWrite={mayWrite}
        locked={locked}
        onUpdate={onSave}
        onPick={onUpdate}
      />
    </Panel>
  );
}

/// The protocol whose port a unit not yet heard dials: what it was added as, JT/T 808 otherwise.
const dialled = (protocol: string | null | undefined) =>
  isDeviceProtocol(protocol) ? protocol : 'jt808';
